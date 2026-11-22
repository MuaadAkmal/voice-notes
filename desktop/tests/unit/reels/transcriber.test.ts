import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import type { ReelVideo } from '../../../src/shared/channels';
import { MIGRATIONS } from '../../../src/main/store/migrations';
import { makeReelPage } from '../../../src/main/reels/reel-page';
import { createReelTranscriber } from '../../../src/main/reels/transcriber';
import { NoteStore } from '../../../src/main/store/note-store';
import { REELS_FOLDER } from '../../../src/shared/reels/page';

let store: NoteStore;
let videos: Record<string, ReelVideo>;
let said: Record<string, string>;
let log: string[];
let changes: number;

const reel = (shortcode: string, caption = '') => ({
  shortcode,
  url: `https://www.instagram.com/reel/${shortcode}/`,
  creator: 'chef',
  creatorName: '',
  caption,
  hashtags: [],
  savedAt: 1,
});
const idOf = (code: string) => store.reels.list().find((r) => r.shortcode === code)!.id;

beforeEach(() => {
  store = NoteStore.open(fs.mkdtempSync(path.join(os.tmpdir(), 'vn-rt-')), () => 1000);
  store.reels.import([reel('AAA01', 'Easy pasta'), reel('BBB02'), reel('CCC03')], new Map(), false);
  videos = {};
  said = {};
  log = [];
  changes = 0;
});
afterEach(() => store.close());

const make = () =>
  createReelTranscriber({
    store: store.reels,
    video: async (code) => videos[code] ?? { kind: 'none' },
    download: async (url) => {
      log.push(`download ${url}`);
      return new TextEncoder().encode(url);
    },
    toWav: async (bytes, mime) => {
      log.push(`wav ${mime}`);
      return bytes;
    },
    transcribe: async (wav, name) => {
      const url = new TextDecoder().decode(wav);
      log.push(`transcribe ${name}`);
      const text = said[url];
      if (text === undefined) throw new Error('Set up transcription first');
      return text;
    },
    changed: () => void changes++,
  });

it('downloads the reel’s video, sends its sound to the provider and keeps the text on the reel', async () => {
  videos.AAA01 = { kind: 'ok', url: 'https://x.fbcdn.net/a.mp4' };
  said['https://x.fbcdn.net/a.mp4'] = 'Boil the water first';
  const t = make();
  expect(await t.many([idOf('AAA01')])).toEqual({ done: 1, failed: 0, error: null });
  expect(log).toEqual(['download https://x.fbcdn.net/a.mp4', 'wav video/mp4', 'transcribe AAA01.wav']);
  expect(store.reels.get(idOf('AAA01'))!.transcript).toBe('Boil the water first');
  expect(changes).toBe(1);
});

it('keeps no speech as an empty transcript, so it isn’t asked for again', async () => {
  videos.AAA01 = { kind: 'ok', url: 'u' };
  said.u = '';
  await make().many([idOf('AAA01')]);
  expect(store.reels.get(idOf('AAA01'))!.transcript).toBe('');
});

it('says why a reel couldn’t be transcribed, and carries on with the rest', async () => {
  videos.AAA01 = { kind: 'gone' };
  videos.CCC03 = { kind: 'ok', url: 'c' };
  said.c = 'third';
  const result = await make().many([idOf('AAA01'), idOf('BBB02'), idOf('CCC03')]);
  expect(result).toEqual({ done: 1, failed: 2, error: 'This reel is no longer on Instagram' });
  expect(store.reels.get(idOf('AAA01'))!.transcript).toBeNull();
  expect(store.reels.get(idOf('CCC03'))!.transcript).toBe('third');
});

it('a photo has nothing to hear; the provider’s own error comes through', async () => {
  store.reels.setThumb(idOf('AAA01'), { thumb: 'ready', media: 'image' });
  expect((await make().many([idOf('AAA01')])).error).toBe("It's a photo: there's nothing to hear");
  videos.BBB02 = { kind: 'ok', url: 'b' };
  expect((await make().many([idOf('BBB02')])).error).toBe('Set up transcription first');
});

it('one reel at a time, and the same reel asked twice is one job', async () => {
  videos.AAA01 = { kind: 'ok', url: 'a' };
  videos.BBB02 = { kind: 'ok', url: 'b' };
  said.a = 'one';
  said.b = 'two';
  const t = make();
  const id = idOf('AAA01');
  const first = t.one(id);
  expect(t.one(id)).toBe(first);
  await Promise.all([first, t.one(idOf('BBB02'))]);
  expect(log.filter((l) => l.startsWith('download'))).toEqual(['download a', 'download b']);
});

const pageDeps = (t = make()) => ({
  reels: store.reels,
  transcriber: t,
  folders: store.folders,
  pages: store.pages,
  changed: () => void changes++,
});

it('makes a page in the Reels folder, transcribing the reel first', async () => {
  videos.AAA01 = { kind: 'ok', url: 'a' };
  said.a = 'Boil the water first';
  const result = await makeReelPage(pageDeps(), idOf('AAA01'));
  expect(result.error).toBeNull();
  const page = store.pages.get(result.pageId)!;
  expect(page.title).toBe('Easy pasta');
  expect(page.body).toContain('## Transcript\n\nBoil the water first');
  const folder = store.folders.get(page.folderId!)!;
  expect([folder.name, folder.parentId]).toEqual([REELS_FOLDER, null]);
  // The next one goes in the same folder, and a reel already transcribed isn't sent again.
  const again = await makeReelPage(pageDeps(), idOf('AAA01'));
  expect(store.pages.get(again.pageId)!.folderId).toBe(folder.id);
  expect(log.filter((l) => l.startsWith('transcribe'))).toHaveLength(1);
  expect(store.folders.list().filter((f) => f.name === REELS_FOLDER)).toHaveLength(1);
});

it('uses a Reels folder the user already has, whatever its case', async () => {
  const mine = store.folders.create('reels', null);
  videos.AAA01 = { kind: 'ok', url: 'a' };
  said.a = 'x';
  const { pageId } = await makeReelPage(pageDeps(), idOf('AAA01'));
  expect(store.pages.get(pageId)!.folderId).toBe(mine.id);
});

it('migrating gives thumbnails that failed or were gone one more round, and starts every reel untranscribed', () => {
  store.close();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vn-mig17-'));
  const raw = new Database(path.join(dir, 'voice-notes.sqlite'));
  for (const sql of MIGRATIONS.slice(0, 16)) raw.exec(sql);
  raw.pragma('user_version = 16');
  const add = raw.prepare(
    "INSERT INTO reels (id, shortcode, url, saved_at, imported_at, category_id, thumb, thumb_tries, removed_at) VALUES (?, ?, '', 1, 1, 'other', ?, 3, ?)",
  );
  add.run('11111111-1111-4111-8111-111111111111', 'FAIL1', 'failed', null);
  add.run('22222222-2222-4222-8222-222222222222', 'GONE1', 'gone', null);
  add.run('33333333-3333-4333-8333-333333333333', 'READY', 'ready', null);
  add.run('44444444-4444-4444-8444-444444444444', 'HIDDEN', 'failed', 5);
  raw.close();
  store = NoteStore.open(dir, () => 1000);
  const byCode = new Map(store.reels.list().map((r) => [r.shortcode, r]));
  expect(['FAIL1', 'GONE1', 'READY'].map((c) => byCode.get(c)!.thumb)).toEqual(['pending', 'pending', 'ready']);
  expect([...byCode.values()].every((r) => r.transcript === null && r.watchedAt === null)).toBe(true);
  const check = new Database(path.join(dir, 'voice-notes.sqlite'));
  expect(check.prepare("SELECT thumb, thumb_tries FROM reels WHERE shortcode = 'HIDDEN'").get()).toEqual({ thumb: 'failed', thumb_tries: 3 });
  expect(check.prepare("SELECT thumb_tries FROM reels WHERE shortcode = 'FAIL1'").get()).toEqual({ thumb_tries: 0 });
  check.close();
});

it('still makes the page when transcribing fails, and says why', async () => {
  const result = await makeReelPage(pageDeps(), idOf('BBB02'));
  expect(result.error).toBe("Instagram doesn't share this reel's video here. Sign in to Instagram and try again");
  const page = store.pages.get(result.pageId)!;
  expect(page.title).toBe('Reel by @chef');
  expect(page.body).not.toContain('Transcript');
});

it('a reel is watched once (the first time is kept) and can go back to not watched', () => {
  let now = 1000;
  store.close();
  store = NoteStore.open(fs.mkdtempSync(path.join(os.tmpdir(), 'vn-watch-')), () => now);
  store.reels.import([reel('AAA01'), reel('BBB02')], new Map(), false);
  const [a, b] = [idOf('AAA01'), idOf('BBB02')];
  store.reels.setWatched([a], true);
  now = 2000;
  store.reels.setWatched([a, b], true);
  expect([store.reels.get(a)!.watchedAt, store.reels.get(b)!.watchedAt]).toEqual([1000, 2000]);
  store.reels.setWatched([a], false);
  expect([store.reels.get(a)!.watchedAt, store.reels.get(b)!.watchedAt]).toEqual([null, 2000]);
});
