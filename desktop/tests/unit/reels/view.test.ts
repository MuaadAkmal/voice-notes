import { expect, it } from 'vitest';
import type { Reel, ReelFetchResult } from '../../../src/shared/channels';
import { byAccount, fetchResultText, filterReels, importSummaryText, transcribeResultText, unsaveResultText, withCounts } from '../../../src/shared/reels/view';

const reel = (r: Partial<Reel>): Reel => ({
  id: r.shortcode ?? 'x',
  shortcode: 'x',
  url: '',
  creator: '',
  creatorName: '',
  caption: '',
  hashtags: [],
  collections: [],
  savedAt: 0,
  categoryId: 'other',
  sortedBy: 'auto',
  thumb: 'pending',
  media: 'unknown',
  accounts: [],
  transcript: null,
  watchedAt: null,
  ...r,
});
const reels = [
  reel({ shortcode: 'A', caption: 'Exercises for all pains', hashtags: ['gym'], creator: 'rajandroh', categoryId: 'gym' }),
  reel({ shortcode: 'B', caption: 'Piano cover', creator: 'kfirbarpiano', creatorName: 'Kfir Bar' }),
  reel({ shortcode: 'C', caption: 'Señor Fútbol', hashtags: ['football'], categoryId: 'fb' }),
];
const codes = (rs: Reel[]) => rs.map((r) => r.shortcode);

it('All shows every reel; a tab shows its own', () => {
  expect(codes(filterReels(reels, 'all', ''))).toEqual(['A', 'B', 'C']);
  expect(codes(filterReels(reels, 'gym', ''))).toEqual(['A']);
});

it('search matches caption, hashtags, username and display name, accent-insensitively', () => {
  expect(codes(filterReels(reels, 'all', 'pains'))).toEqual(['A']);
  expect(codes(filterReels(reels, 'all', '#gym'))).toEqual(['A']);
  expect(codes(filterReels(reels, 'all', 'kfir bar'))).toEqual(['B']);
  expect(codes(filterReels(reels, 'all', '@rajan'))).toEqual(['A']);
  expect(codes(filterReels(reels, 'all', 'futbol'))).toEqual(['C']);
  expect(codes(filterReels(reels, 'fb', 'piano'))).toEqual([]);
});

it('summarises an import, leaving out the parts that are zero', () => {
  expect(importSummaryText({ added: 87, sorted: 62, toOther: 25, alreadyHere: 325 })).toBe(
    'Imported 87 new reels · 62 sorted · 25 in Other · 325 already here',
  );
  expect(importSummaryText({ added: 1, sorted: 0, toOther: 1, alreadyHere: 0 })).toBe('Imported 1 new reel · 1 in Other');
  expect(importSummaryText({ added: 0, sorted: 0, toOther: 0, alreadyHere: 12 })).toBe('No new reels · 12 already here');
});

it('the account picker shows only what that account saved; All shows everything', () => {
  const rs = [reel({ shortcode: 'A', accounts: ['a1'] }), reel({ shortcode: 'B', accounts: ['a1', 'a2'] }), reel({ shortcode: 'C' })];
  expect(byAccount(rs, 'all').map((r) => r.shortcode)).toEqual(['A', 'B', 'C']);
  expect(byAccount(rs, 'a2').map((r) => r.shortcode)).toEqual(['B']);
});

it('tab counts follow the reels shown', () => {
  const cats = [
    { id: 'gym', name: 'Gym', keywords: [], position: 0, builtin: false, count: 9 },
    { id: 'other', name: 'Other', keywords: [], position: 1000000, builtin: true, count: 9 },
  ];
  expect(withCounts(cats, [reel({ categoryId: 'gym' }), reel({ categoryId: 'gym' })]).map((c) => c.count)).toEqual([2, 0]);
});

it('says how a fetch went, in a line', () => {
  const summary = { added: 3, sorted: 1, toOther: 2, alreadyHere: 4 };
  const none = { created: [], moved: 0 };
  const r = (kind: ReelFetchResult['kind'], found = 7) => fetchResultText({ kind, found, summary, username: 'alice', fromCollections: none });
  expect(r('done')).toBe('@alice: Imported 3 new reels · 1 sorted · 2 in Other · 4 already here');
  expect(r('signed-out')).toBe('@alice: Instagram signed this account out. Sign in again to get its saved reels. (Imported 3 new reels first.)');
  expect(fetchResultText({ kind: 'signed-out', found: 0, summary: { ...summary, added: 0 }, username: 'alice', fromCollections: none })).toBe(
    '@alice: Instagram signed this account out. Sign in again to get its saved reels.',
  );
  expect(r('checkpoint')).toContain('Instagram wants to check it’s you');
  expect(r('rate-limited')).toContain('Instagram asked to slow down');
  expect(r('offline')).toContain('You’re offline');
  expect(r('error')).toContain('Instagram didn’t answer as expected');
});

it('tells what the collections did', () => {
  const summary = { added: 0, sorted: 0, toOther: 0, alreadyHere: 4 };
  expect(fetchResultText({ kind: 'done', found: 4, summary, username: 'alice', fromCollections: { created: ['Recipes', 'Legs'], moved: 5 } })).toBe(
    '@alice: No new reels · 4 already here · 2 categories from your collections · 5 moved into them',
  );
  expect(fetchResultText({ kind: 'done', found: 4, summary, username: 'alice', fromCollections: { created: [], moved: 1 } })).toBe(
    '@alice: No new reels · 4 already here · 1 moved into your collections',
  );
});
it('says how an unsave went', () => {
  expect(unsaveResultText({ unsaved: 1, stillSaved: 0, signInAgain: [] })).toBe('Unsaved 1 reel on Instagram');
  expect(unsaveResultText({ unsaved: 3, stillSaved: 0, signInAgain: [] })).toBe('Unsaved 3 reels on Instagram');
  expect(unsaveResultText({ unsaved: 2, stillSaved: 1, signInAgain: [] })).toBe('Unsaved 2 reels on Instagram · 1 still saved, kept here');
  expect(unsaveResultText({ unsaved: 0, stillSaved: 2, signInAgain: ['bob', 'eve'] })).toBe(
    "Couldn't unsave 2 reels: sign in again to @bob, @eve",
  );
  expect(unsaveResultText({ unsaved: 0, stillSaved: 1, signInAgain: [] })).toBe("Couldn't unsave 1 reel on Instagram");
});

it('search matches what is said in a transcribed reel', () => {
  const said = [...reels, reel({ shortcode: 'D', caption: 'watch this', transcript: 'Preheat the oven to two hundred degrees' })];
  expect(codes(filterReels(said, 'all', 'oven'))).toEqual(['D']);
  expect(codes(filterReels(said, 'all', 'preheat watch'))).toEqual(['D']);
});

it('says how transcribing went', () => {
  expect(transcribeResultText({ done: 1, failed: 0, error: null })).toBe('Transcribed');
  expect(transcribeResultText({ done: 4, failed: 0, error: null })).toBe('Transcribed 4 reels');
  expect(transcribeResultText({ done: 0, failed: 1, error: "You're offline" })).toBe("Couldn't transcribe: You're offline");
  expect(transcribeResultText({ done: 0, failed: 3, error: 'Set up transcription first' })).toBe("Couldn't transcribe 3 reels: Set up transcription first");
  expect(transcribeResultText({ done: 2, failed: 1, error: 'This reel is no longer on Instagram' })).toBe(
    "Transcribed 2 · 1 couldn't be: This reel is no longer on Instagram",
  );
});

it('Not watched keeps only reels never watched, within the tab and the search', () => {
  const some = [reel({ shortcode: 'A', caption: 'pasta', watchedAt: 5 }), reel({ shortcode: 'B', caption: 'pasta' }), reel({ shortcode: 'C', categoryId: 'fb' })];
  expect(codes(filterReels(some, 'all', '', true))).toEqual(['B', 'C']);
  expect(codes(filterReels(some, 'all', 'pasta', true))).toEqual(['B']);
  expect(codes(filterReels(some, 'fb', '', true))).toEqual(['C']);
  expect(codes(filterReels(some, 'all', ''))).toEqual(['A', 'B', 'C']);
});
