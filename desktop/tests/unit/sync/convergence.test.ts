import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { guardWidgets, ensureLaterPage } from '../../../src/main/later';
import { DEFAULT_SETTINGS } from '../../../src/main/settings';
import { NoteStore, toRow } from '../../../src/main/store/note-store';
import { SyncEngine } from '../../../src/main/sync/engine';
import { applyRemotePrefs, recordPrefs } from '../../../src/main/sync/prefs';
import type { Settings } from '../../../src/shared/channels';
import type { PushRequest } from '../../../src/shared/sync/protocol';
import { SYNCED_KEYS } from '../../../src/shared/sync-ops';
import { ReferenceServer } from './reference-server';

type PC = { name: string; store: NoteStore; engine: SyncEngine; settings: () => Settings; update: (p: Partial<Settings>) => void };
const dirs: string[] = [];
let ids = 0;
const newId = () => `w${++ids}`;

function pc(name: string, server: ReferenceServer, start: number, initial: Partial<Settings> = {}): PC {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `vn-conv-${name}-`));
  dirs.push(dir);
  let clock = start;
  const store = NoteStore.open(dir, () => (clock += 1000), () => name);
  open.push(store);
  let settings: Settings = { ...DEFAULT_SETTINGS, ...initial };
  const updateSettings = (patch: Partial<Settings>, opts: { record?: boolean } = {}) => {
    patch = guardWidgets(patch, settings, newId);
    settings = { ...settings, ...patch };
    if (opts.record !== false) recordPrefs(patch, store.sync.outbox);
    return settings;
  };
  const engine = new SyncEngine(store, server, {
    get: () => settings,
    update: updateSettings,
    applyRemote: (prefs) => applyRemotePrefs(prefs, { getSettings: () => settings, updateSettings, pages: store.pages, deviceName: name }),
  });
  return { name, store, engine, settings: () => settings, update: (p) => void updateSettings(p) };
}

function pair() {
  const server = new ReferenceServer();
  const a = pc('PC-A', server, 1_000_000);
  const b = pc('PC-B', server, 2_000_000);
  return { server, a, b };
}

const enable = (p: PC) => p.engine.enable(p.settings());
const snapshot = (p: PC) => ({
  notes: p.store.list().map(toRow).sort((x, y) => x.id.localeCompare(y.id)),
  pages: p.store.pages.list().sort((x, y) => x.id.localeCompare(y.id)),
  folders: p.store.folders.list().sort((x, y) => x.id.localeCompare(y.id)),
  meals: p.store.fitness.meals('2026-11-22').map(({ updatedAt: _u, ...m }) => m),
  water: p.store.fitness.water('2026-11-22').map((w) => [w.id, w.ml]),
  profile: p.store.fitness.profile(),
  prefs: Object.fromEntries(SYNCED_KEYS.map((k) => [k, p.settings()[k]])),
});

/** Syncs in the given order until nothing changes, then checks both PCs hold the same data. */
async function converge(order: PC[]) {
  for (const p of [...order, ...order]) await p.engine.sync();
  expect(snapshot(order[0])).toEqual(snapshot(order[1]));
  expect(order.every((p) => p.store.sync.outbox.pending().length === 0)).toBe(true);
}

/** Runs a scenario twice: syncing A first, then B first. */
function both(name: string, scenario: (a: PC, b: PC, server: ReferenceServer) => Promise<void>) {
  for (const first of ['A', 'B']) {
    it(`${name} (${first} syncs first)`, async () => {
      const { server, a, b } = pair();
      enable(a);
      enable(b);
      await scenario(...((first === 'A' ? [a, b] : [b, a]) as [PC, PC]), server);
    });
  }
}

const open: NoteStore[] = [];
afterEach(() => {
  for (const s of open.splice(0)) s.close();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const audio = () => ({ bytes: Buffer.from('abc'), durationMs: 1500, mimeType: 'audio/webm;codecs=opus', source: 'mic' as const });

both('a rename on one PC and a star on the other both survive', async (a, b) => {
  const n = await a.store.create(audio());
  await a.engine.sync();
  await b.engine.sync();
  a.store.rename(n.id, 'Spanish verbs');
  b.store.setStarred([n.id], true);
  await converge([a, b]);
  expect(b.store.get(n.id)).toMatchObject({ title: 'Spanish verbs', starred: true });
});

both('the same page edited on both keeps both texts', async (a, b) => {
  const p = a.store.pages.create(null);
  a.store.pages.rename(p.id, 'Plan');
  await a.engine.sync();
  await b.engine.sync();
  a.store.pages.setBody(p.id, `text from ${a.name}`);
  b.store.pages.setBody(p.id, `text from ${b.name}`);
  await converge([a, b]);
  const pages = a.store.pages.list();
  expect(pages).toHaveLength(2);
  expect(pages.map((x) => x.body).sort()).toEqual([`text from ${a.name}`, `text from ${b.name}`].sort());
  expect(pages.find((x) => x.id !== p.id)!.title).toMatch(/^Plan \(conflict, PC-[AB]\)$/);
});

both('a quick-add entry survives a body edit on the other PC', async (a, b) => {
  const p = a.store.pages.create(null);
  a.store.pages.setBody(p.id, 'intro');
  await a.engine.sync();
  await b.engine.sync();
  a.store.pages.appendEntry(p.id, 'buy milk');
  b.store.pages.setBody(p.id, 'intro, edited');
  await converge([a, b]);
  const [page] = a.store.pages.list();
  expect(page.body).toContain('intro, edited');
  expect(page.body).toContain('buy milk');
  expect(a.store.pages.list()).toHaveLength(1);
});

both('folders moved into each other never make a loop', async (a, b) => {
  const x = a.store.folders.create('X', null);
  const y = a.store.folders.create('Y', null);
  await a.engine.sync();
  await b.engine.sync();
  a.store.folders.move(x.id, y.id);
  b.store.folders.move(y.id, x.id);
  await converge([a, b]);
  const folders = a.store.folders.list();
  const parents = Object.fromEntries(folders.map((f) => [f.id, f.parentId]));
  expect(parents[x.id] === y.id && parents[y.id] === x.id).toBe(false);
});

both('a delete wins over a rename', async (a, b) => {
  const n = await a.store.create(audio());
  await a.engine.sync();
  await b.engine.sync();
  await a.store.delete(n.id);
  b.store.rename(n.id, 'renamed');
  await converge([a, b]);
  expect(a.store.get(n.id)).toBeUndefined();
  expect(b.store.get(n.id)).toBeUndefined();
});

both('a push whose answer is lost is not applied twice', async (a, b, server) => {
  const p = a.store.pages.create(null);
  await a.engine.sync();
  a.store.pages.appendEntry(p.id, 'once');
  server.dropNextAck();
  await expect(a.engine.sync()).rejects.toThrow('connection lost');
  await converge([a, b]);
  expect(b.store.pages.get(p.id)!.body.match(/once/g)).toHaveLength(1);
});

both('an edit made after a lost answer still reaches the other PC', async (a, b, server) => {
  const p = a.store.pages.create(null);
  await a.engine.sync();
  a.store.pages.setBody(p.id, 'one');
  server.dropNextAck();
  await expect(a.engine.sync()).rejects.toThrow('connection lost');
  a.store.pages.setBody(p.id, 'one two');
  await converge([a, b]);
  expect(b.store.pages.get(p.id)!.body).toBe('one two');
  expect(a.store.pages.get(p.id)!.body).toBe('one two');
});

both('a delete made after a lost answer still reaches the other PC', async (a, b, server) => {
  const p = a.store.pages.create(null);
  server.dropNextAck();
  await expect(a.engine.sync()).rejects.toThrow('connection lost');
  await a.store.pages.deleteMany([p.id]);
  await converge([a, b]);
  expect(b.store.pages.get(p.id)).toBeUndefined();
  expect((await server.row('page', p.id))?.deleted).toBe(true);
});

it('turning sync on for a second PC keeps the account\'s Home layout and adds its own cards', async () => {
  const server = new ReferenceServer();
  const a = pc('PC-A', server, 1_000_000);
  const b = pc('PC-B', server, 2_000_000);
  const pa = a.store.pages.create(null);
  a.update({ transcribeLanguage: 'es', homeWidgets: [{ id: 'wa', type: 'page', pageId: pa.id }, { id: 'qa', type: 'quick-add', pageId: pa.id, label: 'Learn' }] });
  enable(a);
  await a.engine.sync();
  const pb = b.store.pages.create(null);
  b.update({ transcribeLanguage: 'fr', homeWidgets: [{ id: 'wb', type: 'page', pageId: pb.id }] });
  enable(b);
  await converge([b, a]);
  for (const p of [a, b]) {
    expect(p.settings().transcribeLanguage).toBe('es');
    expect(p.settings().homeWidgets.map((w) => w.id).sort()).toEqual(['qa', 'wa', 'wb']);
  }
});

it('two PCs with their own data end up with everything, and one Review later page', async () => {
  const { a, b } = pair();
  for (const p of [a, b]) {
    const later = ensureLaterPage(p.settings(), p.store.pages, newId);
    if (later) p.update(later);
    p.store.pages.appendEntry(p.settings().laterPageId!, `link from ${p.name}`);
    await p.store.create(audio());
    p.store.folders.create(`Folder ${p.name}`, null);
    p.store.folders.create('Shared name', null);
  }
  enable(a);
  enable(b);
  await converge([a, b]);
  expect(a.store.list()).toHaveLength(2);
  expect(a.store.folders.list().map((f) => f.name).sort()).toEqual(['Folder PC-A', 'Folder PC-B', 'Shared name', 'Shared name (2)']);
  const locked = a.settings().homeWidgets.filter((w) => w.locked);
  expect(locked).toHaveLength(1);
  expect(locked[0].pageId).toBe(a.settings().laterPageId);
  const titles = a.store.pages.list().map((p) => p.title).sort();
  expect(titles).toHaveLength(2);
  expect(titles).toContain('Review later');
  expect(titles.find((t) => t !== 'Review later')).toMatch(/^Review later \(PC-[AB]\)$/);
  // nothing saved on either PC is lost
  const bodies = a.store.pages.list().map((p) => p.body).join('\n');
  expect(bodies).toContain('link from PC-A');
  expect(bodies).toContain('link from PC-B');
});

both('a note moved into a folder the other PC deleted ends up in its parent', async (a, b) => {
  const top = a.store.folders.create('Top', null);
  const f = a.store.folders.create('F', top.id);
  const n = await a.store.create(audio());
  await a.engine.sync();
  await b.engine.sync();
  a.store.folders.delete(f.id);
  b.store.moveNotes([n.id], f.id);
  await converge([a, b]);
  expect(a.store.get(n.id)!.folderId).toBe(top.id);
  expect(a.store.folders.get(f.id)).toBeUndefined();
});

it('the outbox empties and the cursor advances', async () => {
  const { a, b } = pair();
  enable(a);
  enable(b);
  a.store.pages.create(null);
  await a.engine.sync();
  await b.engine.sync();
  expect(a.store.sync.outbox.pending()).toEqual([]);
  expect(b.store.sync.state.cursor()).toBeGreaterThan(0);
  expect(b.store.pages.list()).toHaveLength(1);
});

it('a first sync from settings that lack a synced key queues no setting without a value', async () => {
  const server = new ReferenceServer();
  const pushed: PushRequest[] = [];
  const push = server.push.bind(server);
  server.push = async (req) => (pushed.push(req), push(req));
  // As a profile saved before the key existed would load.
  const a = pc('PC-A', server, 1_000_000, { ttsVoice: undefined } as unknown as Partial<Settings>);
  enable(a);
  await a.engine.sync();
  const sent = pushed.flatMap((r) => r.mutations.map((m) => m.op)).filter((op) => op.op === 'prefs.set');
  expect(sent.length).toBeGreaterThan(0);
  expect(sent.every((op) => 'value' in op && op.value !== undefined)).toBe(true);
  expect(a.store.sync.outbox.pending()).toEqual([]);
});

const NOON = new Date(2026, 10, 22, 12).getTime();
const PROFILE = { sex: 'female' as const, birthYear: 1998, heightCm: 162, activity: 1 as const, goal: 'lose' as const, targetKg: 58, paceKgPerWeek: 0.5, glassMl: 250, targets: {} };

both('meals, water and the profile from each PC end up on both', async (a, b) => {
  const meal = a.store.fitness.addMeal({ at: NOON, kind: 'lunch', text: '2 rotis', status: 'pending', tries: 0, items: [] });
  b.store.fitness.addWater(250, NOON + 1000);
  a.store.fitness.setProfile(PROFILE);
  await converge([a, b]);
  b.store.fitness.updateMeal(meal.id, { kind: 'dinner' });
  a.store.fitness.addWater(500, NOON + 2000);
  await converge([a, b]);
  expect(b.store.fitness.meals('2026-11-22').map((m) => m.kind)).toEqual(['dinner']);
  expect(a.store.fitness.water('2026-11-22').map((w) => w.ml).sort()).toEqual([250, 500]);
  expect(b.store.fitness.profile()).toMatchObject(PROFILE);
});

it('a PC that pulled while it was too old for fitness pulls from the start once, then from its cursor', async () => {
  const { server, a, b } = pair();
  enable(a);
  enable(b);
  a.store.fitness.addMeal({ at: NOON, kind: 'lunch', text: 'dal', status: 'pending', tries: 0, items: [] });
  a.store.pages.create(null);
  await a.engine.sync();
  // B as an older app: pulled everything it could store, so its cursor is past the meal.
  const old = await server.pull({ clientId: 'B', cursor: 0 });
  b.store.sync.state.setCursor(old.cursor);
  const cursors: (number | undefined)[] = [];
  const pull = server.pull.bind(server);
  server.pull = (req) => (cursors.push(req.cursor), expect(req.entities).toEqual(expect.arrayContaining(['meal', 'fitness'])), pull(req));
  await b.engine.sync();
  expect(b.store.fitness.meals('2026-11-22').map((m) => m.text)).toEqual(['dal']);
  expect(b.store.pages.list()).toHaveLength(a.store.pages.list().length); // nothing doubled
  await b.engine.sync();
  expect(cursors[0]).toBe(0);
  expect(cursors[cursors.length - 1]).toBe(old.cursor);
});

it('against a server from before fitness, notes and pages still sync and fitness changes wait until it knows them', async () => {
  const server = new ReferenceServer();
  // As the sync function deployed before fitness: no `kinds` in a pull, and a fitness change is refused (400).
  let old = true;
  const pull = server.pull.bind(server);
  const push = server.push.bind(server);
  server.pull = async (req) => {
    const res = await pull(old ? { clientId: req.clientId, cursor: req.cursor } : req);
    if (!old) return res;
    const { kinds: _k, ...rest } = res;
    return rest;
  };
  server.push = async (req) => {
    if (old && req.mutations.some((m) => /^(meal|water|weight|fitness)\./.test(m.op.op))) throw new Error('Invalid change meal.create');
    return push(req);
  };
  const a = pc('PC-A', server, 1_000_000);
  enable(a);
  a.store.fitness.addMeal({ at: NOON, kind: 'lunch', text: 'dal', status: 'pending', tries: 0, items: [] });
  const page = a.store.pages.create(null);
  await a.engine.sync();
  expect((await server.rows()).map((r) => r.id)).toContain(page.id);
  expect(a.store.sync.outbox.pending().map((e) => e.op.op)).toEqual(['meal.create']);
  // The server is updated: the next sync sends the meal.
  old = false;
  await a.engine.sync();
  expect(a.store.sync.outbox.pending()).toEqual([]);
  expect((await server.rows()).some((r) => r.entity === 'meal')).toBe(true);
});
