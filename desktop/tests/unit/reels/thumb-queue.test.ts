import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NoteStore } from '../../../src/main/store/note-store';
import { ThumbQueue, type PosterResult } from '../../../src/main/reels/thumb-queue';

let store: NoteStore;
let results: Map<string, PosterResult[]>;
let fetched: string[];
let written: string[];
let thumbs: { id: string; thumb: string; media: string }[];
let busy: boolean;
let queue: ThumbQueue;

const ok = (): PosterResult => ({ kind: 'ok', jpeg: Buffer.from('jpg'), media: 'video' });
const thumbOf = (code: string) => store.reels.list().find((r) => r.shortcode === code)!.thumb;

beforeEach(() => {
  vi.useFakeTimers();
  store = NoteStore.open(fs.mkdtempSync(path.join(os.tmpdir(), 'vn-thumbq-')));
  results = new Map();
  fetched = [];
  written = [];
  thumbs = [];
  busy = false;
  queue = new ThumbQueue({
    store: store.reels,
    source: {
      fetch: async (code) => {
        fetched.push(code);
        return results.get(code)?.shift() ?? ok();
      },
    },
    writeFile: (p) => void written.push(path.basename(p)),
    busy: () => busy,
    onThumb: (e) => void thumbs.push(e),
    timers: { setTimeout, clearTimeout },
  });
});
afterEach(() => {
  queue.stop();
  store.close();
  vi.useRealTimers();
});

const add = (...codes: string[]) =>
  store.reels.import(
    codes.map((c, i) => ({ shortcode: c, url: '', creator: '', creatorName: '', caption: '', hashtags: [], savedAt: i })),
    new Map(),
    false,
  );

it('fetches pending reels one at a time, 3 s apart, oldest saved first', async () => {
  add('AAAAA', 'BBBBB');
  queue.start();
  await vi.advanceTimersByTimeAsync(0);
  expect(fetched).toEqual(['AAAAA']);
  expect(written).toEqual(['AAAAA.jpg']);
  expect(thumbOf('AAAAA')).toBe('ready');
  expect(thumbs).toEqual([{ id: expect.any(String), thumb: 'ready', media: 'video' }]);
  await vi.advanceTimersByTimeAsync(2999);
  expect(fetched).toEqual(['AAAAA']);
  await vi.advanceTimersByTimeAsync(1);
  expect(fetched).toEqual(['AAAAA', 'BBBBB']);
});

it('marks a missing post gone', async () => {
  add('AAAAA');
  results.set('AAAAA', [{ kind: 'gone' }]);
  queue.start();
  await vi.advanceTimersByTimeAsync(0);
  expect(thumbOf('AAAAA')).toBe('gone');
  expect(thumbs[0]).toMatchObject({ thumb: 'gone' });
});

it('counts a retry and fails the reel after 3', async () => {
  add('AAAAA');
  results.set('AAAAA', [{ kind: 'retry' }, { kind: 'retry' }, { kind: 'retry' }]);
  queue.start();
  await vi.advanceTimersByTimeAsync(0);
  expect(thumbOf('AAAAA')).toBe('pending');
  await vi.advanceTimersByTimeAsync(6000);
  expect(fetched).toHaveLength(3);
  expect(thumbOf('AAAAA')).toBe('failed');
});

it('offline marks nothing and tries the same reel again a minute later', async () => {
  add('AAAAA');
  results.set('AAAAA', [{ kind: 'offline' }]);
  queue.start();
  await vi.advanceTimersByTimeAsync(0);
  expect(thumbOf('AAAAA')).toBe('pending');
  await vi.advanceTimersByTimeAsync(59_999);
  expect(fetched).toEqual(['AAAAA']);
  await vi.advanceTimersByTimeAsync(1);
  expect(fetched).toEqual(['AAAAA', 'AAAAA']);
  expect(thumbOf('AAAAA')).toBe('ready');
});

it('pauses 15 minutes when rate limited', async () => {
  add('AAAAA', 'BBBBB');
  results.set('AAAAA', [{ kind: 'retry', rateLimited: true }]);
  queue.start();
  await vi.advanceTimersByTimeAsync(0);
  await vi.advanceTimersByTimeAsync(15 * 60_000 - 1);
  expect(fetched).toEqual(['AAAAA']);
  await vi.advanceTimersByTimeAsync(1);
  expect(fetched).toEqual(['AAAAA', 'AAAAA']);
});

it('being rate limited doesn’t count as one of the reel’s tries', async () => {
  add('AAAAA');
  const limited: PosterResult = { kind: 'retry', rateLimited: true };
  results.set('AAAAA', [limited, limited, limited, limited]);
  queue.start();
  // Four answers, all limited: more than the three tries a reel gets.
  await vi.advanceTimersByTimeAsync(0);
  for (let i = 0; i < 3; i++) await vi.advanceTimersByTimeAsync(15 * 60_000);
  expect(fetched).toEqual(['AAAAA', 'AAAAA', 'AAAAA', 'AAAAA']);
  expect(store.reels.list()[0].thumb).toBe('pending');
});

it('pauses 15 minutes after 5 retries in a row', async () => {
  add('AAAAA', 'BBBBB');
  for (const c of ['AAAAA', 'BBBBB']) results.set(c, [{ kind: 'retry' }, { kind: 'retry' }, { kind: 'retry' }]);
  queue.start();
  await vi.advanceTimersByTimeAsync(4 * 3000); // A three times (then failed), B twice
  expect(fetched).toHaveLength(5);
  await vi.advanceTimersByTimeAsync(15 * 60_000 - 1);
  expect(fetched).toHaveLength(5);
  await vi.advanceTimersByTimeAsync(1);
  expect(fetched).toHaveLength(6);
});

it('waits while recording or dictating', async () => {
  add('AAAAA');
  busy = true;
  queue.start();
  await vi.advanceTimersByTimeAsync(30_000);
  expect(fetched).toEqual([]);
  busy = false;
  await vi.advanceTimersByTimeAsync(10_000);
  expect(fetched).toEqual(['AAAAA']);
});

it('kick starts an idle queue at once and does nothing while it is waiting', async () => {
  queue.start();
  await vi.advanceTimersByTimeAsync(0);
  add('AAAAA');
  queue.kick();
  await vi.advanceTimersByTimeAsync(0);
  expect(fetched).toEqual(['AAAAA']);
  add('BBBBB');
  queue.kick(); // the 3 s gap is still running
  await vi.advanceTimersByTimeAsync(0);
  expect(fetched).toEqual(['AAAAA']);
  await vi.advanceTimersByTimeAsync(3000);
  expect(fetched).toEqual(['AAAAA', 'BBBBB']);
});

it('stop cancels the waiting timer', async () => {
  add('AAAAA', 'BBBBB');
  queue.start();
  await vi.advanceTimersByTimeAsync(0);
  queue.stop();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(fetched).toEqual(['AAAAA']);
});

it('a source that throws counts as a retry', async () => {
  add('AAAAA');
  const q = new ThumbQueue({
    store: store.reels,
    source: { fetch: async () => Promise.reject(new Error('boom')) },
    writeFile: () => undefined,
    busy: () => false,
    onThumb: () => undefined,
    timers: { setTimeout, clearTimeout },
  });
  q.start();
  await vi.advanceTimersByTimeAsync(0);
  expect(thumbOf('AAAAA')).toBe('pending');
  await vi.advanceTimersByTimeAsync(6000);
  q.stop();
  expect(thumbOf('AAAAA')).toBe('failed');
});
