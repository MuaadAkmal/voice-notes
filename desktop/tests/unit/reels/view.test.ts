import { expect, it } from 'vitest';
import type { Reel } from '../../../src/shared/channels';
import { filterReels, importSummaryText } from '../../../src/shared/reels/view';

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
  expect(importSummaryText({ added: 87, sorted: 62, toOther: 25, alreadyHere: 325, collections: [] })).toBe(
    'Imported 87 new reels · 62 sorted · 25 in Other · 325 already here',
  );
  expect(importSummaryText({ added: 1, sorted: 0, toOther: 1, alreadyHere: 0, collections: [] })).toBe('Imported 1 new reel · 1 in Other');
  expect(importSummaryText({ added: 0, sorted: 0, toOther: 0, alreadyHere: 12, collections: [] })).toBe('No new reels · 12 already here');
});
