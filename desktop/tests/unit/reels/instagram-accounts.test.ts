import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createInstagramAccounts, type InstagramSide } from '../../../src/main/reels/instagram-accounts';
import { NoteStore } from '../../../src/main/store/note-store';
import { mediaIdOf, SELF_PATH, UNKNOWN_USERNAME, type IgResponse, type UnsaveOutcome } from '../../../src/shared/reels/instagram';

let store: NoteStore;
let side: InstagramSide & { signIns: ({ igUserId: string; username: string } | null)[]; cleared: string[]; out: Set<string>; pages: Map<string, IgResponse[]>; other: Map<string, IgResponse>; closed: number; asked: string[]; broken: boolean; lists: Map<string, { id: string; name: string }[]>; unsaved: string[]; unsaveAnswers: Map<string, UnsaveOutcome> };
let changes: number;
let progress: { accountId: string; found: number }[];
let ids: number;
let waits: number;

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
  waits = 0;
  const owner = new Map<string, string>();
  side = {
    signIns: [],
    cleared: [],
    out: new Set(),
    pages: new Map(),
    other: new Map(),
    closed: 0,
    asked: [],
    broken: false,
    lists: new Map(),
    unsaved: [],
    unsaveAnswers: new Map(),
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
    async unsave(partition, shortcode) {
      side.unsaved.push(`${owner.get(partition)} ${shortcode}`);
      return side.unsaveAnswers.get(shortcode) ?? 'unsaved';
    },
    async collections(partition) {
      return side.lists.get(owner.get(partition)!) ?? [];
    },
    client(partition) {
      const queue = side.pages.get(owner.get(partition)!) ?? [];
      return {
        get: async (p) => {
          side.asked.push(`${owner.get(partition)} ${p}`);
          if (side.broken) throw new Error('page crashed');
          return p.startsWith('/api/v1/feed/saved/posts/') ? (queue.shift() ?? page([], false)) : (side.other.get(p) ?? { status: 200, json: { items: [], more_available: false } });
        },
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
    wait: async () => void waits++,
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
    summary: { added: 3, sorted: 0, toOther: 3, alreadyHere: 0 },
    fromCollections: { created: [], moved: 0 },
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

it('every fetch turns the account’s collections into categories and moves their reels in', async () => {
  const ig = make();
  side.signIns.push({ igUserId: '111', username: 'alice' });
  const a = (await ig.signIn())!;
  side.lists.set('alice', [{ id: '17', name: 'Recipes' }]);
  side.other.set('/api/v1/feed/collection/17/posts/', page(['BBB02'], false));
  side.pages.set('alice', [page(['AAA01', 'BBB02'], false)]);
  const first = await ig.fetch(a.id);
  expect(first.fromCollections).toEqual({ created: ['Recipes'], moved: 1 });
  const recipes = store.reels.categories().find((c) => c.name === 'Recipes')!.id;
  expect(store.reels.list().find((r) => r.shortcode === 'BBB02')!.categoryId).toBe(recipes);
  // A later fetch reads collections again: a reel newly added to one moves too.
  side.other.set('/api/v1/feed/collection/17/posts/', page(['AAA01', 'BBB02'], false));
  side.pages.set('alice', [page(['AAA01', 'BBB02'], false)]);
  const second = await ig.fetch(a.id);
  expect(second.fromCollections).toEqual({ created: [], moved: 1 });
  expect(store.reels.list().find((r) => r.shortcode === 'AAA01')!.categoryId).toBe(recipes);
});
const VIDEO = 'https://instagram.fblr2-3.fna.fbcdn.net/o1/v/t16/f2/m86/a.mp4?oe=1';
const AAA01_INFO = `/api/v1/media/${mediaIdOf('AAA01')}/info/`;
const info = (url: string): IgResponse => ({ status: 200, json: { items: [{ code: 'AAA01', video_versions: [{ width: 720, height: 1280, url }] }] } });

it('asks the account that saved a reel for its video file', async () => {
  const ig = make();
  side.signIns.push({ igUserId: '111', username: 'alice' }, { igUserId: '222', username: 'bob' });
  await ig.signIn();
  const b = (await ig.signIn())!;
  side.pages.set('bob', [page(['AAA01'], false)]);
  await ig.fetch(b.id);
  side.asked = [];
  side.closed = 0;
  side.other.set(AAA01_INFO, info(VIDEO));
  expect(await ig.video('AAA01')).toBe(VIDEO);
  expect(side.asked).toEqual([`bob ${AAA01_INFO}`]);
  expect(side.closed).toBe(1);
});

it('falls back to another signed-in account when the one that saved it is signed out', async () => {
  const ig = make();
  side.signIns.push({ igUserId: '111', username: 'alice' }, { igUserId: '222', username: 'bob' });
  await ig.signIn();
  const b = (await ig.signIn())!;
  side.pages.set('bob', [page(['AAA01'], false)]);
  await ig.fetch(b.id);
  side.out.add('persist:ig-id2');
  side.asked = [];
  side.other.set(AAA01_INFO, info(VIDEO));
  expect(await ig.video('AAA01')).toBe(VIDEO);
  expect(side.asked).toEqual([`alice ${AAA01_INFO}`]);
});

it('no video file: nobody signed in, no video in the answer, a link off Instagram’s hosts, or a failed request', async () => {
  const ig = make();
  expect(await ig.video('AAA01')).toBeNull();
  side.signIns.push({ igUserId: '111', username: 'alice' });
  await ig.signIn();
  expect(await ig.video('AAA01')).toBeNull();
  side.other.set(AAA01_INFO, info('https://evil.example.com/a.mp4'));
  expect(await ig.video('AAA01')).toBeNull();
  side.other.set(AAA01_INFO, info(VIDEO));
  side.broken = true;
  expect(await ig.video('AAA01')).toBeNull();
});

const POSTER = 'https://scontent.cdninstagram.com/v/cover.jpg';
const coverInfo = (url: string, video = true): IgResponse => ({
  status: 200,
  json: {
    items: [
      {
        code: 'AAA01',
        image_versions2: { candidates: [{ width: 320, height: 568, url: `${url}?small` }, { width: 1080, height: 1920, url }] },
        ...(video ? { video_versions: [{ width: 720, height: 1280, url: VIDEO }] } : {}),
      },
    ],
  },
});

it('asks a signed-in account for a reel’s cover image, the biggest one, and whether it’s a video', async () => {
  const ig = make();
  side.signIns.push({ igUserId: '111', username: 'alice' });
  await ig.signIn();
  side.other.set(AAA01_INFO, coverInfo(POSTER));
  expect(await ig.poster('AAA01')).toEqual({ url: POSTER, media: 'video' });
  side.other.set(AAA01_INFO, coverInfo(POSTER, false));
  expect(await ig.poster('AAA01')).toEqual({ url: POSTER, media: 'image' });
});

it('no cover image: nobody signed in, a refused request, or a link off Instagram’s hosts; a 429 says so', async () => {
  const ig = make();
  expect(await ig.poster('AAA01')).toBeNull();
  side.signIns.push({ igUserId: '111', username: 'alice' });
  await ig.signIn();
  side.other.set(AAA01_INFO, { status: 404, json: { items: [{ image_versions2: { candidates: [{ url: POSTER }] } }] } });
  expect(await ig.poster('AAA01')).toBeNull();
  side.other.set(AAA01_INFO, { status: 429, json: null });
  expect(await ig.poster('AAA01')).toBe('rate-limited');
  side.other.set(AAA01_INFO, coverInfo('https://evil.example.com/a.jpg'));
  expect(await ig.poster('AAA01')).toBeNull();
});

it('an account signed in without its username learns it on the next fetch', async () => {
  const ig = make();
  side.signIns.push({ igUserId: '111', username: UNKNOWN_USERNAME });
  const a = (await ig.signIn())!;
  side.other.set(SELF_PATH, { status: 200, json: { form_data: { username: 'alice', email: 'not@kept.example' } } });
  side.pages.set(UNKNOWN_USERNAME, [page(['AAA01'], false)]);
  const result = await ig.fetch(a.id);
  expect(result.username).toBe('alice');
  expect((await ig.views()).map((v) => v.username)).toEqual(['alice']);
  // Known from then on: not asked again.
  side.asked = [];
  side.pages.set(UNKNOWN_USERNAME, [page([], false)]);
  await ig.fetch(a.id);
  expect(side.asked.filter((x) => x.endsWith(SELF_PATH))).toEqual([]);
});

/** alice saved AAA01 and BBB02, bob saved BBB02 and CCC03. */
async function twoAccounts() {
  const ig = make();
  side.signIns.push({ igUserId: '111', username: 'alice' }, { igUserId: '222', username: 'bob' });
  const a = (await ig.signIn())!;
  const b = (await ig.signIn())!;
  side.pages.set('alice', [page(['AAA01', 'BBB02'], false)]);
  side.pages.set('bob', [page(['BBB02', 'CCC03'], false)]);
  await ig.fetch(a.id);
  await ig.fetch(b.id);
  const id = (code: string) => store.reels.list().find((r) => r.shortcode === code)!.id;
  return { ig, a, b, id };
}

it('unsaves a reel on every signed-in account that saved it, a pause between, then removes it from the app', async () => {
  const { ig, id } = await twoAccounts();
  waits = 0;
  const result = await ig.unsave([id('AAA01'), id('BBB02')]);
  expect(result).toEqual({ unsaved: 2, stillSaved: 0, signInAgain: [] });
  expect(side.unsaved).toEqual(['alice AAA01', 'alice BBB02', 'bob BBB02']);
  expect(waits).toBe(2);
  expect(store.reels.list().map((r) => r.shortcode)).toEqual(['CCC03']);
});

it('a reel that one account saved and is signed out of stays, saying which account to sign in to again', async () => {
  const { ig, id } = await twoAccounts();
  side.out.add('persist:ig-id2');
  const result = await ig.unsave([id('BBB02'), id('CCC03')]);
  expect(result).toEqual({ unsaved: 0, stillSaved: 2, signInAgain: ['bob'] });
  // alice's save of BBB02 is gone (pressed), bob's stays: the reel stays, saved by bob.
  expect(side.unsaved).toEqual(['alice BBB02']);
  expect(store.reels.list().find((r) => r.shortcode === 'BBB02')!.accounts).toHaveLength(1);
});

it('a press that fails keeps the reel; one Instagram already shows unsaved counts as done', async () => {
  const { ig, id } = await twoAccounts();
  side.unsaveAnswers.set('AAA01', 'failed');
  side.unsaveAnswers.set('CCC03', 'not-saved');
  expect(await ig.unsave([id('AAA01'), id('CCC03')])).toEqual({ unsaved: 1, stillSaved: 1, signInAgain: [] });
  expect(store.reels.list().map((r) => r.shortcode).sort()).toEqual(['AAA01', 'BBB02']);
});

it('a reel no signed-in account saved can’t be unsaved from here', async () => {
  const { ig, a, b, id } = await twoAccounts();
  const reel = id('CCC03');
  await ig.signOut(b.id);
  expect(await ig.unsave([reel])).toEqual({ unsaved: 0, stillSaved: 1, signInAgain: [] });
  expect(side.unsaved).toEqual([]);
  void a;
});
