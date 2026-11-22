import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { NoteStore } from '../../src/main/store/note-store';
import type { ParsedReel } from '../../src/shared/reels/export';

let clock: number;
let store: NoteStore;

beforeEach(() => {
  clock = 1000;
  store = NoteStore.open(fs.mkdtempSync(path.join(os.tmpdir(), 'vn-reels-')), () => clock);
});
afterEach(() => store.close());

const parsed = (code: string, r: Partial<ParsedReel> = {}): ParsedReel => ({
  shortcode: code,
  url: `https://www.instagram.com/reel/${code}/`,
  creator: '',
  creatorName: '',
  caption: '',
  hashtags: [],
  savedAt: 100,
  ...r,
});
const none = new Map<string, string[]>();
const byCode = (code: string) => store.reels.list().find((r) => r.shortcode === code)!;
const countOf = (name: string) => store.reels.categories().find((c) => c.name === name)!.count;

it('starts with only Other', () => {
  expect(store.reels.categories()).toEqual([
    { id: 'other', name: 'Other', keywords: [], position: 1000000, builtin: true, count: 0 },
  ]);
});

it('imports, auto-sorting when asked', () => {
  store.reels.addCategory('Gym', ['fitness']);
  store.reels.addCategory('Football', []);
  const summary = store.reels.import(
    [parsed('A', { hashtags: ['fitness'] }), parsed('B', { caption: 'football skills' }), parsed('C', { caption: 'sunset' })],
    none,
    true,
  );
  expect(summary).toEqual({ added: 3, sorted: 2, toOther: 1, alreadyHere: 0, collections: [] });
  expect(countOf('Gym')).toBe(1);
  expect(countOf('Football')).toBe(1);
  expect(countOf('Other')).toBe(1);
  expect(byCode('A')).toMatchObject({ sortedBy: 'auto', thumb: 'pending', media: 'unknown' });
});

it('puts everything in Other when autoSort is false', () => {
  store.reels.addCategory('Gym', []);
  const summary = store.reels.import([parsed('A', { caption: 'gym' })], none, false);
  expect(summary).toMatchObject({ added: 1, sorted: 0, toOther: 1 });
  expect(byCode('A').categoryId).toBe('other');
});

it('lists newest saved first', () => {
  store.reels.import([parsed('OLD', { savedAt: 1 }), parsed('NEW', { savedAt: 9 })], none, false);
  expect(store.reels.list().map((r) => r.shortcode)).toEqual(['NEW', 'OLD']);
});

it('re-import adds only new reels, merges collections and an earlier savedAt, never moves a reel', () => {
  const fb = store.reels.addCategory('Football', []);
  store.reels.import([parsed('A', { savedAt: 50 }), parsed('B'), parsed('C')], none, true);
  store.reels.move([byCode('A').id], fb.id);
  const summary = store.reels.import(
    [parsed('A', { savedAt: 10, caption: 'gym' }), parsed('B'), parsed('C'), parsed('D')],
    new Map([['A', ['Saves']], ['D', ['Saves']]]),
    true,
  );
  expect(summary).toEqual({ added: 1, sorted: 0, toOther: 1, alreadyHere: 3, collections: ['Saves'] });
  expect(byCode('A')).toMatchObject({ categoryId: fb.id, sortedBy: 'manual', collections: ['Saves'], savedAt: 10 });
});

it('re-import skips removed reels', () => {
  store.reels.import([parsed('A')], none, false);
  store.reels.remove([byCode('A').id]);
  expect(store.reels.list()).toEqual([]);
  expect(store.reels.import([parsed('A')], none, false)).toMatchObject({ added: 0, alreadyHere: 1 });
  expect(store.reels.list()).toEqual([]);
});

it('remove deletes the thumbnail file', () => {
  store.reels.import([parsed('A')], none, false);
  fs.mkdirSync(path.dirname(store.reels.thumbPath('A')), { recursive: true });
  fs.writeFileSync(store.reels.thumbPath('A'), 'jpg');
  store.reels.remove([byCode('A').id]);
  expect(fs.existsSync(store.reels.thumbPath('A'))).toBe(false);
});

it('a manual move writes creator memory and later imports follow it', () => {
  const fb = store.reels.addCategory('Football', []);
  store.reels.import([parsed('A', { creator: 'messi_fan' })], none, true);
  store.reels.move([byCode('A').id], fb.id);
  store.reels.import([parsed('B', { creator: 'messi_fan', caption: 'sunset' })], none, true);
  expect(byCode('B')).toMatchObject({ categoryId: fb.id, sortedBy: 'auto' });
});

it('deleting a category sends its reels to Other as auto and drops its creator memory', () => {
  const fb = store.reels.addCategory('Football', []);
  store.reels.import([parsed('A', { creator: 'x', caption: 'football' }), parsed('B', { creator: 'y' })], none, true);
  store.reels.move([byCode('B').id], fb.id);
  store.reels.deleteCategory(fb.id);
  expect(store.reels.categories().map((c) => c.name)).toEqual(['Other']);
  expect(byCode('A')).toMatchObject({ categoryId: 'other', sortedBy: 'auto' });
  expect(byCode('B')).toMatchObject({ categoryId: 'other', sortedBy: 'auto' });
  expect(countOf('Other')).toBe(2);
  // Creator y's memory went with the category: a new Football doesn't inherit it.
  const fb2 = store.reels.addCategory('Football', []);
  expect(store.reels.sortOther()).toBe(1); // A, by its caption
  expect(byCode('A').categoryId).toBe(fb2.id);
  expect(byCode('B').categoryId).toBe('other');
});

it('sortOther leaves manual reels in Other alone', () => {
  store.reels.import([parsed('A', { caption: 'football' })], none, false);
  store.reels.move([byCode('A').id], 'other');
  store.reels.addCategory('Football', []);
  expect(store.reels.sortOther()).toBe(0);
});

it('rejects renaming or deleting Other, and duplicate or empty names', () => {
  store.reels.addCategory('Gym', []);
  expect(() => store.reels.updateCategory('other', { name: 'Misc' })).toThrow();
  expect(() => store.reels.deleteCategory('other')).toThrow();
  expect(() => store.reels.addCategory('gym', [])).toThrow();
  expect(() => store.reels.addCategory('other', [])).toThrow();
  expect(() => store.reels.addCategory('  ', [])).toThrow();
});

it('updates a category name and keywords', () => {
  const g = store.reels.addCategory('Gym', []);
  store.reels.updateCategory(g.id, { name: 'Fitness', keywords: ['workout'] });
  expect(store.reels.categories()[0]).toMatchObject({ name: 'Fitness', keywords: ['workout'] });
});

it('new categories go last before Other, and Other stays last after reorder', () => {
  const a = store.reels.addCategory('A', []);
  const b = store.reels.addCategory('B', []);
  expect(store.reels.categories().map((c) => c.name)).toEqual(['A', 'B', 'Other']);
  store.reels.reorderCategories(['other', b.id, a.id]);
  expect(store.reels.categories().map((c) => c.name)).toEqual(['B', 'A', 'Other']);
});

it('hands out pending thumbnails oldest saved first', () => {
  store.reels.import([parsed('NEW', { savedAt: 9 }), parsed('OLD', { savedAt: 1 })], none, false);
  expect(store.reels.nextPendingThumb()).toEqual({ id: byCode('OLD').id, shortcode: 'OLD' });
  store.reels.setThumb(byCode('OLD').id, { thumb: 'ready', media: 'video' });
  expect(byCode('OLD')).toMatchObject({ thumb: 'ready', media: 'video' });
  expect(store.reels.nextPendingThumb()?.shortcode).toBe('NEW');
});

it('thumb retries fail after 3', () => {
  store.reels.import([parsed('A')], none, false);
  const id = byCode('A').id;
  store.reels.setThumb(id, { retry: true });
  store.reels.setThumb(id, { retry: true });
  expect(byCode('A').thumb).toBe('pending');
  store.reels.setThumb(id, { retry: true });
  expect(byCode('A').thumb).toBe('failed');
  expect(store.reels.nextPendingThumb()).toBeUndefined();
});

it('imports 1,500 reels in under 2 s', () => {
  store.reels.addCategory('Gym', ['fitness']);
  const many = Array.from({ length: 1500 }, (_, i) => parsed(`R${i}`, { creator: `c${i % 50}`, caption: 'a fitness reel', hashtags: ['x', 'y'] }));
  const t = performance.now();
  expect(store.reels.import(many, none, true).added).toBe(1500);
  expect(performance.now() - t).toBeLessThan(2000);
});

it('re-import gives failed thumbnails another go', () => {
  store.reels.import([parsed('A')], none, false);
  const id = byCode('A').id;
  for (let i = 0; i < 3; i++) store.reels.setThumb(id, { retry: true });
  expect(byCode('A').thumb).toBe('failed');
  store.reels.import([parsed('A')], none, false);
  expect(byCode('A').thumb).toBe('pending');
  // And it gets three fresh tries, not one.
  store.reels.setThumb(id, { retry: true });
  expect(byCode('A').thumb).toBe('pending');
});

// Instagram accounts (migration 15).
it('adds Instagram accounts; the same Instagram user signing in again swaps its session', () => {
  const { account: a, replacedPartition } = store.reels.addAccount('111', 'alice', 'p1');
  expect(replacedPartition).toBeNull();
  expect(store.reels.accounts()).toEqual([{ id: a.id, username: 'alice', fetchedAt: null }]);
  expect(store.reels.partitionOf(a.id)).toBe('p1');
  clock = 2000;
  const again = store.reels.addAccount('111', 'alice_new', 'p2');
  expect(again.account.id).toBe(a.id);
  expect(again.replacedPartition).toBe('p1');
  expect(store.reels.partitionOf(a.id)).toBe('p2');
  expect(store.reels.accounts()).toEqual([{ id: a.id, username: 'alice_new', fetchedAt: null }]);
  store.reels.addAccount('222', 'bob', 'p3');
  expect(store.reels.accounts().map((x) => x.username)).toEqual(['alice_new', 'bob']);
});

it('records which accounts saved a reel, once each', () => {
  const a = store.reels.addAccount('111', 'alice', 'p1').account;
  const b = store.reels.addAccount('222', 'bob', 'p2').account;
  store.reels.import([parsed('A'), parsed('B')], none, false);
  store.reels.addSaves(a.id, ['A', 'B']);
  store.reels.addSaves(a.id, ['A']);
  store.reels.addSaves(b.id, ['A', 'NOT_HERE']);
  expect(byCode('A').accounts.sort()).toEqual([a.id, b.id].sort());
  expect(byCode('B').accounts).toEqual([a.id]);
  expect(store.reels.allSavedBy(a.id, ['A', 'B'])).toBe(true);
  expect(store.reels.allSavedBy(b.id, ['A', 'B'])).toBe(false);
  expect(store.reels.allSavedBy(b.id, [])).toBe(false);
});

it('signing an account out forgets its saves and keeps the reels', () => {
  const a = store.reels.addAccount('111', 'alice', 'p1').account;
  store.reels.import([parsed('A')], none, false);
  store.reels.addSaves(a.id, ['A']);
  expect(store.reels.removeAccount(a.id)).toBe('p1');
  expect(store.reels.accounts()).toEqual([]);
  expect(byCode('A').accounts).toEqual([]);
  expect(store.reels.removeAccount(a.id)).toBeUndefined();
});

it('marks a finished fetch and merges collection names', () => {
  const a = store.reels.addAccount('111', 'alice', 'p1').account;
  clock = 5000;
  store.reels.markFetched(a.id);
  expect(store.reels.accounts()[0].fetchedAt).toBe(5000);
  store.reels.import([parsed('A')], new Map([['A', ['Gym']]]), false);
  store.reels.addCollections(new Map([['A', ['Gym', 'Legs']], ['GONE', ['X']]]));
  expect(byCode('A').collections).toEqual(['Gym', 'Legs']);
});

it('Instagram collections become categories and their reels move in; hand moves stay', () => {
  store.reels.addCategory('gym', []);
  store.reels.import([parsed('A'), parsed('B'), parsed('C'), parsed('D')], none, false);
  store.reels.move([byCode('C').id], 'other'); // by hand
  const r = store.reels.applyCollections(
    new Map([
      ['A', ['Gym', 'Legs']],
      ['B', ['Recipes']],
      ['C', ['Recipes']],
      ['NOT_HERE', ['Recipes']],
    ]),
  );
  expect(r).toEqual({ created: ['Legs', 'Recipes'], moved: 2 });
  const cat = (name: string) => store.reels.categories().find((c) => c.name.toLowerCase() === name.toLowerCase())!.id;
  // An existing category with that name (ignoring case) is used; the first collection wins.
  expect(byCode('A').categoryId).toBe(cat('Gym'));
  expect(byCode('A').collections).toEqual(['Gym', 'Legs']);
  expect(byCode('B').categoryId).toBe(cat('Recipes'));
  expect(byCode('C').categoryId).toBe('other');
  expect(byCode('C').collections).toEqual(['Recipes']);
  expect(byCode('D').categoryId).toBe('other');
});

it('a category made from a collection and then deleted is not made again', () => {
  store.reels.import([parsed('A')], none, false);
  store.reels.applyCollections(new Map([['A', ['Recipes']]]));
  const id = store.reels.categories().find((c) => c.name === 'Recipes')!.id;
  store.reels.deleteCategory(id);
  expect(store.reels.applyCollections(new Map([['A', ['Recipes']]]))).toEqual({ created: [], moved: 0 });
  expect(store.reels.categories().map((c) => c.name)).toEqual(['Other']);
  expect(byCode('A').categoryId).toBe('other');
});

it('a long collection name is cut to a category name', () => {
  store.reels.import([parsed('A')], none, false);
  const long = 'x'.repeat(60);
  expect(store.reels.applyCollections(new Map([['A', [long]]])).created).toEqual(['x'.repeat(40)]);
});
