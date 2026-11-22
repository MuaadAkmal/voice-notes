import fs from 'node:fs';
import path from 'node:path';
import { imageRefs } from '../../shared/page-images';
import type { FitnessProfile, MealRow, WaterRow, WeightRow } from '../../shared/fitness/food';
import { validFitnessRow } from '../../shared/fitness/validate';
import { applyOp, type FolderRow, type NoteRow, type PageRow, type RowOp } from '../../shared/sync-ops';
import type { NoteStore } from '../store/note-store';
import type { PullResponse, ServerRow } from './engine';

type Prefs = PullResponse['prefs'];

/** Which parts of the dashboard a pull touched. */
export type PullChanges = { notes: boolean; pages: boolean; folders: boolean; prefs: boolean; fitness: boolean };

const UPSERT = {
  note: `INSERT INTO notes (id, title, file_path, duration_ms, size_bytes, mime_type, status, created_at, updated_at,
           folder_id, source, kind, window_title, show, starred, transcript, transcript_lang, transcribed_at, version, deleted_at, page_id, polished_at)
         VALUES (@id, @title, @filePath, @durationMs, @sizeBytes, @mimeType, @status, @createdAt, @updatedAt,
           @folderId, @source, @kind, @windowTitle, @show, @starred, @transcript, @transcriptLang, @transcribedAt, @version, NULL, @pageId, @polishedAt)
         ON CONFLICT(id) DO UPDATE SET title = excluded.title, duration_ms = excluded.duration_ms, size_bytes = excluded.size_bytes,
           mime_type = excluded.mime_type, created_at = excluded.created_at, updated_at = excluded.updated_at,
           folder_id = excluded.folder_id, source = excluded.source, kind = excluded.kind, window_title = excluded.window_title,
           show = excluded.show, starred = excluded.starred, transcript = excluded.transcript,
           transcript_lang = excluded.transcript_lang, transcribed_at = excluded.transcribed_at, version = excluded.version,
           deleted_at = NULL, page_id = excluded.page_id, polished_at = excluded.polished_at`,
  page: `INSERT INTO pages (id, title, body, folder_id, starred, created_at, updated_at, version, deleted_at)
         VALUES (@id, @title, @body, @folderId, @starred, @createdAt, @updatedAt, @version, NULL)
         ON CONFLICT(id) DO UPDATE SET title = excluded.title, body = excluded.body, folder_id = excluded.folder_id,
           starred = excluded.starred, created_at = excluded.created_at, updated_at = excluded.updated_at,
           version = excluded.version, deleted_at = NULL`,
  folder: `INSERT INTO folders (id, name, parent_id, created_at, updated_at, version, deleted_at)
           VALUES (@id, @name, @parentId, @createdAt, @updatedAt, @version, NULL)
           ON CONFLICT(id) DO UPDATE SET name = excluded.name, parent_id = excluded.parent_id, created_at = excluded.created_at,
             updated_at = excluded.updated_at, version = excluded.version, deleted_at = NULL`,
  meal: `INSERT INTO fitness_meals (id, at, kind, text, status, tries, items, updated_at, version, deleted_at)
         VALUES (@id, @at, @kind, @text, @status, @tries, @items, @updatedAt, @version, NULL)
         ON CONFLICT(id) DO UPDATE SET at = excluded.at, kind = excluded.kind, text = excluded.text, status = excluded.status,
           tries = excluded.tries, items = excluded.items, updated_at = excluded.updated_at, version = excluded.version, deleted_at = NULL`,
  water: `INSERT INTO fitness_water (id, at, ml, updated_at, version, deleted_at) VALUES (@id, @at, @ml, @updatedAt, @version, NULL)
          ON CONFLICT(id) DO UPDATE SET at = excluded.at, ml = excluded.ml, updated_at = excluded.updated_at, version = excluded.version, deleted_at = NULL`,
  weight: `INSERT INTO fitness_weights (id, at, kg, updated_at, version, deleted_at) VALUES (@id, @at, @kg, @updatedAt, @version, NULL)
           ON CONFLICT(id) DO UPDATE SET at = excluded.at, kg = excluded.kg, updated_at = excluded.updated_at, version = excluded.version, deleted_at = NULL`,
  fitness: `INSERT INTO fitness_profile (id, data, updated_at, version, deleted_at) VALUES (@id, @data, @updatedAt, @version, NULL)
            ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, version = excluded.version, deleted_at = NULL`,
};
const TABLE = {
  note: 'notes',
  page: 'pages',
  folder: 'folders',
  meal: 'fitness_meals',
  water: 'fitness_water',
  weight: 'fitness_weights',
  fitness: 'fitness_profile',
} as const;

/**
 * Writes what the server sent, in one transaction, without queueing anything back. Changes this PC
 * hasn't had acked yet are laid on top of the pulled rows, so what the user just did stays visible
 * (and the next pull, after the push, brings the server's verdict). A pulled delete always wins.
 */
export function applyPull(store: NoteStore, res: PullResponse, onPrefs: (prefs: Prefs) => void): PullChanges {
  const { sqlite, rootDir, imagesDir } = store.syncAccess();
  const outbox = store.sync.outbox;
  const now = Date.now();
  const goneFiles: string[] = [];
  const goneImages = new Set<string>();

  const changed: PullChanges = {
    notes: res.rows.some((r) => r.entity === 'note'),
    pages: res.rows.some((r) => r.entity === 'page'),
    folders: res.rows.some((r) => r.entity === 'folder'),
    prefs: res.prefs.length > 0,
    fitness: res.rows.some((r) => r.entity === 'meal' || r.entity === 'water' || r.entity === 'weight' || r.entity === 'fitness'),
  };

  sqlite.transaction(() => {
    for (const row of res.rows) {
      // A kind this PC doesn't store is passed over (the server only sends the kinds a pull names).
      if (!Object.hasOwn(TABLE, row.entity)) continue;
      const table = TABLE[row.entity];
      if (row.deleted) {
        const local = sqlite.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(row.id) as Record<string, unknown> | undefined;
        if (local && local.deleted_at == null) {
          sqlite.prepare(`UPDATE ${table} SET deleted_at = ?, version = ? WHERE id = ?`).run(now, row.version, row.id);
          if (row.entity === 'note') {
            goneFiles.push(path.join(rootDir, local.file_path as string));
            goneFiles.push(path.join(rootDir, `recordings/${row.id}.polished.mp3`));
          }
          if (row.entity === 'page') for (const f of imageRefs(local.body as string)) goneImages.add(f);
        }
        sqlite.prepare('DELETE FROM outbox WHERE entity_id = ? AND in_flight = 0').run(row.id);
        continue;
      }
      // The server already has the row, so a create still waiting here would only overwrite it.
      const pending = outbox
        .pending(row.id)
        .map((e) => e.op as RowOp)
        .filter((op) => !op.op.endsWith('.create'));
      const merged = pending.reduce<Record<string, unknown> | undefined>((r, op) => applyOp(r, op), { ...row.data });
      if (!merged) continue; // deleted here, delete not pushed yet: it will win on the server
      // A fitness row this PC can't store is passed over: failing it would stop every pull after it.
      if (isFitness(row.entity) && !validFitnessRow(row.entity, merged)) {
        console.warn('[sync] passed over a malformed', row.entity, row.id);
        continue;
      }
      write(sqlite, row, merged, rootDir, goneFiles);
    }
    res.prefs.length && onPrefs(res.prefs);
    store.sync.state.setCursor(res.cursor);
  })();

  // The rows are committed; a file Windows holds open (a note playing) is left for reconcile at boot.
  for (const file of goneFiles) removeQuietly(file);
  if (goneImages.size) {
    for (const p of store.pages.list()) for (const f of imageRefs(p.body)) goneImages.delete(f);
    for (const f of goneImages) removeQuietly(path.join(imagesDir, f));
  }
  return changed;
}

const isFitness = (e: string): e is 'meal' | 'water' | 'weight' | 'fitness' => e === 'meal' || e === 'water' || e === 'weight' || e === 'fitness';

function removeQuietly(file: string): void {
  try {
    fs.rmSync(file, { force: true });
  } catch (err) {
    console.warn('[sync] could not remove', file, err);
  }
}

function write(sqlite: ReturnType<NoteStore['syncAccess']>['sqlite'], row: ServerRow, data: Record<string, unknown>, rootDir: string, goneFiles: string[]): void {
  const version = row.version;
  if (row.entity === 'note') {
    const n = data as NoteRow;
    const filePath = `recordings/${n.id}.webm`;
    // A note from another PC: its audio downloads on first play (sync/files.ts).
    const status = fs.existsSync(path.join(rootDir, filePath)) ? 'ok' : 'remote';
    // The polished reading was made, replaced or removed on another PC: our copy is the old one.
    // The server's file keeps one path, so only polishedAt tells; the next play downloads the new one.
    const before = sqlite.prepare('SELECT polished_at FROM notes WHERE id = ?').get(n.id) as { polished_at: number | null } | undefined;
    if (before && before.polished_at !== (n.polishedAt ?? null)) goneFiles.push(path.join(rootDir, `recordings/${n.id}.polished.mp3`));
    // pageId, polishedAt: absent from rows older apps sent (a named parameter must be there).
    sqlite.prepare(UPSERT.note).run({ pageId: null, ...n, polishedAt: n.polishedAt ?? null, filePath, status, starred: n.starred ? 1 : 0, version });
  } else if (row.entity === 'page') {
    const p = data as PageRow;
    sqlite.prepare(UPSERT.page).run({ ...p, starred: p.starred ? 1 : 0, version });
  } else if (row.entity === 'meal') {
    const m = data as MealRow;
    sqlite.prepare(UPSERT.meal).run({ ...m, items: JSON.stringify(m.items ?? []), version });
  } else if (row.entity === 'water') {
    sqlite.prepare(UPSERT.water).run({ ...(data as WaterRow), version });
  } else if (row.entity === 'weight') {
    sqlite.prepare(UPSERT.weight).run({ ...(data as WeightRow), version });
  } else if (row.entity === 'fitness') {
    const p = data as FitnessProfile;
    sqlite.prepare(UPSERT.fitness).run({ id: row.id, data: JSON.stringify(p), updatedAt: p.updatedAt, version });
  } else {
    const f = data as FolderRow;
    sqlite.prepare(UPSERT.folder).run({ ...f, version });
  }
}
