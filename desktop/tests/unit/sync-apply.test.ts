import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NoteStore, toRow } from '../../src/main/store/note-store';
import { applyPull } from '../../src/main/sync/apply';
import type { PullResponse, ServerRow } from '../../src/main/sync/engine';

let root: string;
let store: NoteStore;
const audio = () => ({ bytes: Buffer.from('abc'), durationMs: 1500, mimeType: 'audio/webm;codecs=opus', source: 'mic' as const });
const pull = (rows: ServerRow[], cursor = 9): PullResponse => ({ cursor, hasMore: false, rows, prefs: [] });

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'vn-apply-'));
  store = NoteStore.open(root, () => 1000, () => 'PC-A');
  store.sync.state.setEnabled(true);
});
afterEach(() => {
  store.close();
  fs.rmSync(root, { recursive: true, force: true });
});

it('a pulled note appears with its version, and the cursor moves', () => {
  const row = {
    id: '11111111-1111-4111-8111-111111111111',
    title: 'From B',
    durationMs: 2000,
    sizeBytes: 9,
    mimeType: 'audio/webm',
    createdAt: 5,
    updatedAt: 6,
    folderId: null,
    source: 'mic' as const,
    kind: 'note' as const,
    windowTitle: null,
    show: null,
    starred: true,
    transcript: null,
    transcriptLang: null,
    transcribedAt: null, polishedAt: null,
  };
  applyPull(store, pull([{ entity: 'note', id: row.id, version: 4, deleted: false, data: row }]), () => undefined);
  expect(toRow(store.get(row.id)!)).toEqual(row);
  expect(store.sync.outbox.rowVersion('note', row.id)).toBe(4);
  expect(store.sync.state.cursor()).toBe(9);
  expect(store.sync.outbox.pending()).toEqual([]); // applying never queues changes
});

it('a pulled voice block keeps its page; an older app’s row without one is an ordinary note', () => {
  const base = {
    title: 'Block', durationMs: 2000, sizeBytes: 9, mimeType: 'audio/webm', createdAt: 5, updatedAt: 6, folderId: null,
    source: 'mic' as const, kind: 'note' as const, windowTitle: null, show: null, starred: false, transcript: null,
    transcriptLang: null, transcribedAt: null, polishedAt: null,
  };
  const block = { ...base, id: '21111111-1111-4111-8111-111111111111', pageId: '31111111-1111-4111-8111-111111111111' };
  const plain = { ...base, id: '41111111-1111-4111-8111-111111111111' };
  applyPull(store, pull([
    { entity: 'note', id: block.id, version: 4, deleted: false, data: block },
    { entity: 'note', id: plain.id, version: 5, deleted: false, data: plain },
  ]), () => undefined);
  expect(store.get(block.id)!.pageId).toBe(block.pageId);
  expect(toRow(store.get(block.id)!)).toEqual(block);
  expect(store.get(plain.id)!.pageId).toBeNull();
  expect(toRow(store.get(plain.id)!)).toEqual(plain);
});

it('a pulled note keeps its polishedAt; a row without one stores null', () => {
  const base = {
    title: 'P', durationMs: 2000, sizeBytes: 9, mimeType: 'audio/webm', createdAt: 5, updatedAt: 6, folderId: null,
    source: 'mic' as const, kind: 'note' as const, windowTitle: null, show: null, starred: false, transcript: null,
    transcriptLang: null, transcribedAt: null,
  };
  const withIt = { ...base, id: '51111111-1111-4111-8111-111111111111', polishedAt: 99 };
  const without = { ...base, id: '61111111-1111-4111-8111-111111111111' };
  applyPull(store, pull([
    { entity: 'note', id: withIt.id, version: 4, deleted: false, data: withIt },
    { entity: 'note', id: without.id, version: 5, deleted: false, data: without },
  ] as never), () => undefined);
  expect(store.get(withIt.id)!.polishedAt).toBe(99);
  expect(store.get(without.id)!.polishedAt).toBeNull();
});

describe('a polished reading changed on another PC', () => {
  const id = '71111111-1111-4111-8111-111111111111';
  const data = (polishedAt: number | null) => ({
    id, title: 'P', durationMs: 2000, sizeBytes: 9, mimeType: 'audio/webm', createdAt: 5, updatedAt: 6, folderId: null,
    source: 'mic' as const, kind: 'note' as const, windowTitle: null, show: null, starred: false, transcript: null,
    transcriptLang: null, transcribedAt: null, polishedAt,
  });
  const polishedFile = () => path.join(store.recordingsDir, `${id}.polished.mp3`);
  const pullNote = (version: number, polishedAt: number | null, deleted = false) =>
    applyPull(store, pull([{ entity: 'note', id, version, deleted, data: data(polishedAt) }] as never), () => undefined);
  beforeEach(() => {
    pullNote(1, 5);
    fs.writeFileSync(polishedFile(), 'old');
  });

  it('replaces our copy when polishedAt changes', () => {
    pullNote(2, 9);
    expect(fs.existsSync(polishedFile())).toBe(false);
    expect(store.get(id)!.polishedAt).toBe(9);
  });
  it('removes our copy when polishedAt is cleared', () => {
    pullNote(2, null);
    expect(fs.existsSync(polishedFile())).toBe(false);
  });
  it('removes our copy when the note is deleted', () => {
    pullNote(2, 5, true);
    expect(fs.existsSync(polishedFile())).toBe(false);
  });
  it('keeps our copy when polishedAt is unchanged', () => {
    pullNote(2, 5);
    expect(fs.existsSync(polishedFile())).toBe(true);
  });
});

it('a pulled delete hides the note, removes its audio and drops our waiting changes', async () => {
  const n = await store.create(audio());
  store.rename(n.id, 'mine');
  applyPull(store, pull([{ entity: 'note', id: n.id, version: 5, deleted: true, data: null }]), () => undefined);
  expect(store.get(n.id)).toBeUndefined();
  expect(fs.existsSync(store.absolutePath(n))).toBe(false);
  expect(store.sync.outbox.pending(n.id)).toEqual([]);
});

it('a file that cannot be removed does not stop the pull', async () => {
  const n = await store.create(audio());
  const m = await store.create(audio());
  // Stands in for a file Windows keeps open: rmSync throws on it.
  fs.rmSync(store.absolutePath(n));
  fs.mkdirSync(store.absolutePath(n));
  fs.writeFileSync(path.join(store.absolutePath(n), 'x'), 'x');
  expect(() =>
    applyPull(
      store,
      pull([
        { entity: 'note', id: n.id, version: 5, deleted: true, data: null },
        { entity: 'note', id: m.id, version: 6, deleted: true, data: null },
      ]),
      () => undefined,
    ),
  ).not.toThrow();
  expect(store.get(n.id)).toBeUndefined();
  expect(fs.existsSync(store.absolutePath(m))).toBe(false);
});

it('our unsent body edit stays on top of a pulled body', () => {
  const p = store.pages.create(null);
  store.pages.setBody(p.id, 'typing…');
  applyPull(
    store,
    pull([{ entity: 'page', id: p.id, version: 3, deleted: false, data: { ...p, title: 'Renamed on B', body: 'old' } }]),
    () => undefined,
  );
  expect(store.pages.get(p.id)).toMatchObject({ title: 'Renamed on B', body: 'typing…' });
});

it('a pulled folder and a page inside it both land', () => {
  const folder = { id: 'f1', name: 'Work', parentId: null, createdAt: 1, updatedAt: 1 };
  const page = { id: 'p1', title: 'Plan', body: 'x', folderId: 'f1', starred: false, createdAt: 1, updatedAt: 1 };
  applyPull(
    store,
    pull([
      { entity: 'folder', id: 'f1', version: 1, deleted: false, data: folder },
      { entity: 'page', id: 'p1', version: 2, deleted: false, data: page },
    ]),
    () => undefined,
  );
  expect(store.folders.list()).toEqual([folder]);
  expect(store.pages.get('p1')).toEqual(page);
});

it('pulled settings are handed over after the rows', () => {
  const seen: unknown[] = [];
  applyPull(store, { cursor: 2, hasMore: false, rows: [], prefs: [{ key: 'transcribeLanguage', value: 'es', version: 2 }] }, (p) => seen.push(...p));
  expect(seen).toEqual([{ key: 'transcribeLanguage', value: 'es', version: 2 }]);
});

it('a pulled note without its file here is remote', () => {
  const id = '22222222-2222-4222-8222-222222222222';
  const row = {
    id, title: 'From B', durationMs: 2000, sizeBytes: 9, mimeType: 'audio/webm', createdAt: 5, updatedAt: 6, folderId: null,
    source: 'mic' as const, kind: 'note' as const, windowTitle: null, show: null, starred: false, transcript: null, transcriptLang: null, transcribedAt: null, polishedAt: null,
  };
  applyPull(store, pull([{ entity: 'note', id, version: 4, deleted: false, data: row }]), () => undefined);
  expect(store.get(id)!.status).toBe('remote');
});

it('a malformed fitness row is passed over: the rest of the pull lands and the cursor moves', () => {
  const NOON = new Date(2026, 10, 22, 12).getTime();
  const good = { id: 'g', at: NOON, kind: 'lunch', text: 'dal', status: 'counted', tries: 1, items: [], updatedAt: 1 };
  const bad = { ...good, id: 'b', kind: null, items: 'roti' };
  const page = { id: 'p', title: 'T', body: '', folderId: null, starred: false, createdAt: 1, updatedAt: 1 };
  const rows = [
    { entity: 'meal', id: 'b', version: 1, deleted: false, data: bad },
    { entity: 'page', id: 'p', version: 2, deleted: false, data: page },
    { entity: 'meal', id: 'g', version: 3, deleted: false, data: good },
  ] as unknown as ServerRow[];
  applyPull(store, pull(rows, 3), () => {});
  expect(store.pages.get('p')?.title).toBe('T');
  expect(store.fitness.meals('2026-11-22').map((m) => m.id)).toEqual(['g']);
  expect(store.sync.state.cursor()).toBe(3);
});
