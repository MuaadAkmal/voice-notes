import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createInstagramAccounts, type InstagramSide } from '../../../src/main/reels/instagram-accounts';
import { NoteStore } from '../../../src/main/store/note-store';
import type { IgResponse } from '../../../src/shared/reels/instagram';

let store: NoteStore;
let side: InstagramSide & { signIns: ({ igUserId: string; username: string } | null)[]; cleared: string[]; out: Set<string>; pages: Map<string, IgResponse[]>; closed: number };
let changes: number;
let progress: { accountId: string; found: number }[];
let ids: number;

const item = (code: string, caption = '') => ({ media: { code, product_type: 'clips', caption: { text: caption }, user: { username: `u_${code}` } } });
const page = (codes: string[], more: boolean): IgResponse => ({
  status: 200,
  json: { items: codes.map((c) => item(c)), more_available: more, next_max_id: more ? 'next' : undefined },
});

beforeEach(() => {
  store = NoteStore.open(fs.mkdtempSync(path.join(os.tmpdir(), 'vn-ig-')), () => 1000);
  changes = 0;
  progress = [];
  ids = 0;
  const owner = new Map<string, string>();
  side = {
    signIns: [],
    cleared: [],
    out: new Set(),
    pages: new Map(),
    closed: 0,
    async signIn(partition) {
      const who = side.signIns.shift() ?? null;
      if (who) owner.set(partition, who.username);
      return who;
    },
    async signedIn(partition) {
      return !side.out.has(partition);
    },
    async clear(partition) {
      side.cleared.push(partition);
    },
    client(partition) {
      const queue = side.pages.get(owner.get(partition)!) ?? [];
      return {
        get: async (p) => (p.startsWith('/api/v1/feed/saved/posts/') ? (queue.shift() ?? page([], false)) : { status: 200, json: { items: [], more_available: false } }),
        close: () => void side.closed++,
      };
    },
  };
});
afterEach(() => store.close());

const make = () =>
  createInstagramAccounts({
    store: store.reels,
    side,
    newId: () => `id${++ids}`,
    autoSort: () => false,
    changed: () => void changes++,
    imported: () => {},
    progress: (p) => progress.push(p),
    wait: async () => {},
    now: () => 5000,
  });

it('signs in to a new account in its own persistent session', async () => {
  const ig = make();
  side.signIns.push({ igUserId: '111', username: 'alice' });
  const a = await ig.signIn();
  expect(a).toMatchObject({ username: 'alice', fetchedAt: null });
  expect(await ig.views()).toEqual([{ ...a, partition: 'persist:ig-id1', signedIn: true }]);
  expect(changes).toBe(1);
});

it('a closed sign-in window leaves no account and clears the half-made session', async () => {
  const ig = make();
  expect(await ig.signIn()).toBeNull();
  expect(await ig.views()).toEqual([]);
  expect(side.cleared).toEqual(['persist:ig-id1']);
});

it('signing in to the same Instagram user again keeps one entry and clears the old session', async () => {
  const ig = make();
  side.signIns.push({ igUserId: '111', username: 'alice' }, { igUserId: '111', username: 'alice' });
  const first = await ig.signIn();
  const second = await ig.signIn();
  expect(second!.id).toBe(first!.id);
  expect((await ig.views()).map((v) => v.partition)).toEqual(['persist:ig-id2']);
  expect(side.cleared).toEqual(['persist:ig-id1']);
});

it('fetches saved reels into the library, page by page, and records the account', async () => {
  const ig = make();
  side.signIns.push({ igUserId: '111', username: 'alice' });
  const a = (await ig.signIn())!;
  side.pages.set('alice', [page(['AAA01', 'BBB02'], true), page(['CCC03'], false)]);
  const result = await ig.fetch(a.id);
  expect(result).toEqual({
    kind: 'done',
    found: 3,
    username: 'alice',
    summary: { added: 3, sorted: 0, toOther: 3, alreadyHere: 0, collections: [] },
  });
  expect(store.reels.list().map((r) => [r.shortcode, r.accounts])).toEqual([
    ['AAA01', [a.id]],
    ['BBB02', [a.id]],
    ['CCC03', [a.id]],
  ]);
  expect(progress).toEqual([
    { accountId: a.id, found: 2 },
    { accountId: a.id, found: 3 },
  ]);
  expect(store.reels.accounts()[0].fetchedAt).toBe(1000);
  expect(side.closed).toBe(1);
});

it('a reel saved by two accounts appears once, owned by both', async () => {
  const ig = make();
  side.signIns.push({ igUserId: '111', username: 'alice' }, { igUserId: '222', username: 'bob' });
  const a = (await ig.signIn())!;
  const b = (await ig.signIn())!;
  side.pages.set('alice', [page(['SHARED', 'ALICE1'], false)]);
  side.pages.set('bob', [page(['SHARED'], false)]);
  await ig.fetch(a.id);
  const r = await ig.fetch(b.id);
  expect(r.summary).toMatchObject({ added: 0, alreadyHere: 1 });
  expect(store.reels.list().find((x) => x.shortcode === 'SHARED')!.accounts.sort()).toEqual([a.id, b.id].sort());
});

it('a session Instagram signed out: says so, keeps reels, and does not mark the fetch done', async () => {
  const ig = make();
  side.signIns.push({ igUserId: '111', username: 'alice' });
  const a = (await ig.signIn())!;
  side.pages.set('alice', [page(['AAA01'], true), { status: 0, json: null }]);
  const r = await ig.fetch(a.id);
  expect(r).toMatchObject({ kind: 'signed-out', found: 1 });
  expect(store.reels.list()).toHaveLength(1);
  expect(store.reels.accounts()[0].fetchedAt).toBeNull();
  side.out.add('persist:ig-id1');
  expect((await ig.views())[0].signedIn).toBe(false);
});

it('one fetch per account at a time: a second ask shares the first', async () => {
  const ig = make();
  side.signIns.push({ igUserId: '111', username: 'alice' });
  const a = (await ig.signIn())!;
  side.pages.set('alice', [page(['AAA01'], false)]);
  const [x, y] = await Promise.all([ig.fetch(a.id), ig.fetch(a.id)]);
  expect(x).toBe(y);
  expect(side.closed).toBe(1);
});

it('signing out forgets the account and its session; its reels stay', async () => {
  const ig = make();
  side.signIns.push({ igUserId: '111', username: 'alice' });
  const a = (await ig.signIn())!;
  side.pages.set('alice', [page(['AAA01'], false)]);
  await ig.fetch(a.id);
  await ig.signOut(a.id);
  expect(await ig.views()).toEqual([]);
  expect(side.cleared).toEqual(['persist:ig-id1']);
  expect(store.reels.list().map((r) => r.accounts)).toEqual([[]]);
  await expect(ig.fetch(a.id)).rejects.toThrow('That Instagram account is no longer signed in here');
});
