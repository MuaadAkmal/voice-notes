import fs from 'node:fs';
import type { HomeWidget, Settings } from '../../shared/channels';
import { imageRefs } from '../../shared/page-images';
import { MAX_HOME_WIDGETS } from '../../shared/home-widgets';
import { type FolderRow, SYNCED_KEYS, type SyncedKey, type SyncOp } from '../../shared/sync-ops';
import { type NoteStore, toRow } from '../store/note-store';
import { type FitnessProfile, type MealRow, PROFILE_ID } from '../../shared/fitness/food';
import { ALL_ENTITIES, MAX_REQUEST_BYTES, type PullResponse, type SyncServer } from '../../shared/sync/protocol';
import { applyPull, type PullChanges } from './apply';

export type { PullResponse, PushRequest, PushResponse, ServerRow, SyncServer } from '../../shared/sync/protocol';
export type { PullChanges } from './apply';

/** How the engine reaches settings.json (main's updateSettings; records synced keys unless record: false). */
export type SettingsPort = {
  get(): Settings;
  update(patch: Partial<Settings>, opts?: { record?: boolean }): Settings;
  applyRemote(prefs: PullResponse['prefs']): void;
};

const PUSH_BATCH = 100;
// The mutations' share of a push request; the rest is room for its ids and the JSON around them.
const PUSH_BYTES = MAX_REQUEST_BYTES - 4096;
const MAX_ROUNDS = 3;
const FITNESS_OP = /^(meal|water|weight|fitness)\./; // push → pull → push again at most this often per run, so a bad merge can't spin

/** Pushes this PC's waiting changes, then pulls everything new, one run at a time. */
export class SyncEngine {
  private running: Promise<PullChanges> | null = null;
  private again = false;
  private changes: PullChanges = noChanges();

  constructor(
    private readonly store: NoteStore,
    private readonly server: SyncServer,
    private readonly settings: SettingsPort,
  ) {}

  /**
   * Turns sync on for this PC and queues everything it has that no account has seen yet (version 0;
   * folders before what's in them), so the first sync uploads it and merges it with the account.
   * Already on: nothing to do.
   */
  enable(settings: Settings): void {
    const { state, outbox } = this.store.sync;
    if (state.enabled()) return;
    const { sqlite } = this.store.syncAccess();
    sqlite.transaction(() => {
      state.setEnabled(true);
      const fresh = (entity: 'note' | 'page' | 'folder', id: string) => outbox.rowVersion(entity, id) === 0;
      for (const folder of parentsFirst(this.store.folders.list().filter((f) => fresh('folder', f.id))))
        outbox.record({ op: 'folder.create', id: folder.id, row: folder }, 0);
      for (const page of this.store.pages.list().filter((p) => fresh('page', p.id)))
        outbox.record({ op: 'page.create', id: page.id, row: page }, 0);
      const notes = this.store.list().filter((n) => fresh('note', n.id));
      for (const note of notes) outbox.record({ op: 'note.create', id: note.id, row: toRow(note) }, 0);
      queueFreshFitness(sqlite, outbox);
      // Their files too: audio that is here, and images the never-synced pages show.
      const { files } = this.store.sync;
      for (const note of notes) if (note.status === 'ok') files.record('audio', `${note.id}.webm`);
      for (const page of this.store.pages.list().filter((p) => fresh('page', p.id)))
        for (const img of imageRefs(page.body)) if (fs.existsSync(this.store.pages.imagePath(img))) files.record('image', img);
      state.setFilesQueued();
      // Settings wait for the first pull: the account's win, this PC only adds what the account lacks.
      state.setPendingPrefs(Object.fromEntries(SYNCED_KEYS.map((key) => [key, settings[key]])));
    })();
  }

  /**
   * Once, for a PC that turned sync on before audio and images synced: queue every file it has
   * (its rows are already in the account, so enable's version-0 rule would skip them all).
   */
  queueExistingFiles(): void {
    const { state, files } = this.store.sync;
    if (!state.enabled() || state.filesQueued()) return;
    this.store.syncAccess().sqlite.transaction(() => {
      for (const note of this.store.list()) if (note.status === 'ok') files.record('audio', `${note.id}.webm`);
      for (const page of this.store.pages.list())
        for (const img of imageRefs(page.body)) if (fs.existsSync(this.store.pages.imagePath(img))) files.record('image', img);
      state.setFilesQueued();
    })();
  }

  /** A call while a run is going returns that run, and one more run follows it. Resolves to what pulls changed. */
  sync(): Promise<PullChanges> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.changes = noChanges();
    this.running = (async () => {
      try {
        await this.mergeFirstPrefs();
        let rounds = 0;
        do {
          this.again = false;
          await this.push();
          await this.pull();
          // A pull can itself queue changes (the Review later merge renames our old page): send them now.
          if (this.store.sync.outbox.pending().some((e) => !this.hold(e.op)) && ++rounds < MAX_ROUNDS) this.again = true;
        } while (this.again);
        return this.changes;
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  /** Fitness changes wait until a pull shows the server stores them (else it refuses the batch and nothing syncs). */
  private hold = (op: SyncOp): boolean => !this.store.sync.state.serverKnowsFitness() && FITNESS_OP.test(op.op);

  private async push(): Promise<void> {
    const { state, outbox } = this.store.sync;
    const take = () => outbox.takeBatch(PUSH_BATCH, PUSH_BYTES, this.hold);
    for (let batch = take(); batch.length; batch = take()) {
      try {
        const res = await this.server.push({
          clientId: state.deviceId(),
          deviceName: state.deviceName(),
          mutations: batch.map((e) => ({ id: e.mutationId, op: e.op, baseVersion: e.baseVersion })),
        });
        outbox.ack(res.acked);
      } catch (err) {
        outbox.release(); // all of it goes again next time; the server applies each change once
        throw err;
      }
    }
  }

  private async pull(seen?: Set<SyncedKey>): Promise<void> {
    const { state } = this.store.sync;
    // Pulling while too old for fitness moved the cursor past its rows: from the start once (applying is idempotent).
    const catchUp = !state.fitnessPulled();
    if (catchUp) state.setCursor(0);
    let res: PullResponse;
    do {
      res = await this.server.pull({ clientId: state.deviceId(), cursor: state.cursor(), entities: [...ALL_ENTITIES] });
      state.setServerKnowsFitness(res.kinds?.includes('meal') ?? false);
      const changed = applyPull(this.store, res, (prefs) => {
        for (const p of prefs) seen?.add(p.key);
        this.settings.applyRemote(prefs);
      });
      for (const k of Object.keys(changed) as (keyof PullChanges)[]) this.changes[k] ||= changed[k];
    } while (res.hasMore);
    if (catchUp) state.setFitnessPulled();
  }

  /**
   * First run after turning sync on: pull the account's settings before sending ours. The account's
   * values win; a key the account doesn't have yet takes ours; Home keeps the account's cards and
   * adds this PC's own (its locked Review later card now points at the account's page).
   */
  private async mergeFirstPrefs(): Promise<void> {
    const { state } = this.store.sync;
    const local = state.pendingPrefs();
    if (!local) return;
    const seen = new Set<SyncedKey>();
    await this.pull(seen);
    for (const key of SYNCED_KEYS) {
      if (key === 'homeWidgets' && seen.has(key)) {
        const account = this.settings.get().homeWidgets;
        const ours = (local.homeWidgets as HomeWidget[]).filter(
          (w) => !w.locked && !account.some((a) => a.id === w.id || (a.type === w.type && a.pageId === w.pageId)),
        );
        if (ours.length) this.settings.update({ homeWidgets: [...account, ...ours].slice(0, MAX_HOME_WIDGETS + 1) });
      } else if (!seen.has(key) && local[key] !== undefined) {
        this.settings.update({ [key]: local[key] } as Partial<Settings>);
      }
    }
    state.setPendingPrefs(null);
  }
}

/** Folders ordered so every parent comes before its children. */
function parentsFirst(folders: FolderRow[]): FolderRow[] {
  const out: FolderRow[] = [];
  const placed = new Set<string>();
  let left = folders;
  while (left.length) {
    const ready = left.filter((f) => !f.parentId || placed.has(f.parentId) || !folders.some((p) => p.id === f.parentId));
    if (!ready.length) return [...out, ...left]; // a loop can't happen locally; never spin
    for (const f of ready) {
      out.push(f);
      placed.add(f.id);
    }
    left = left.filter((f) => !placed.has(f.id));
  }
  return out;
}

function noChanges(): PullChanges {
  return { notes: false, pages: false, folders: false, prefs: false, fitness: false };
}

/** Fitness rows no account has seen (version 0), for a PC turning sync on. */
function queueFreshFitness(sqlite: ReturnType<NoteStore['syncAccess']>['sqlite'], outbox: NoteStore['sync']['outbox']): void {
  type Meal = { id: string; at: number; kind: MealRow['kind']; text: string; status: MealRow['status']; tries: number; items: string; updated_at: number };
  for (const r of sqlite.prepare('SELECT * FROM fitness_meals WHERE version = 0 AND deleted_at IS NULL').all() as Meal[])
    outbox.record({ op: 'meal.create', id: r.id, row: { id: r.id, at: r.at, kind: r.kind, text: r.text, status: r.status, tries: r.tries, items: JSON.parse(r.items), updatedAt: r.updated_at } }, 0);
  for (const r of sqlite.prepare('SELECT id, at, ml, updated_at FROM fitness_water WHERE version = 0 AND deleted_at IS NULL').all() as { id: string; at: number; ml: number; updated_at: number }[])
    outbox.record({ op: 'water.create', id: r.id, row: { id: r.id, at: r.at, ml: r.ml, updatedAt: r.updated_at } }, 0);
  for (const r of sqlite.prepare('SELECT id, at, kg, updated_at FROM fitness_weights WHERE version = 0 AND deleted_at IS NULL').all() as { id: string; at: number; kg: number; updated_at: number }[])
    outbox.record({ op: 'weight.create', id: r.id, row: { id: r.id, at: r.at, kg: r.kg, updatedAt: r.updated_at } }, 0);
  const profile = sqlite.prepare("SELECT data FROM fitness_profile WHERE version = 0 AND deleted_at IS NULL AND id = 'profile'").get() as { data: string } | undefined;
  if (profile) outbox.record({ op: 'fitness.set', id: PROFILE_ID, row: JSON.parse(profile.data) as FitnessProfile }, 0);
}
