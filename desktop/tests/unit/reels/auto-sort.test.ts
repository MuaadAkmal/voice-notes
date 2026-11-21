import { expect, it } from 'vitest';
import { chooseCategory, type SortInput } from '../../../src/shared/reels/auto-sort';

const cats = [
  { id: 'gym', name: 'Gym', keywords: ['workout', 'fitness'], position: 0, builtin: false },
  { id: 'fb', name: 'Football', keywords: [], position: 1, builtin: false },
  { id: 'other', name: 'Other', keywords: [], position: 1000000, builtin: true },
];
const reel = (r: Partial<SortInput>): SortInput => ({ creator: '', caption: '', hashtags: [], collections: [], ...r });
const pick = (r: Partial<SortInput>, memory = new Map<string, string>()) => chooseCategory(reel(r), cats, memory);

it('creator memory wins first', () => {
  expect(pick({ creator: 'x', caption: 'gym' }, new Map([['x', 'fb']]))).toEqual({ categoryId: 'fb', matched: true });
});

it('ignores memory pointing at a missing category', () => {
  expect(pick({ creator: 'x', caption: 'gym' }, new Map([['x', 'gone']]))).toEqual({ categoryId: 'gym', matched: true });
});

it('hashtag prefix match', () => {
  expect(pick({ hashtags: ['gymlife'] }).categoryId).toBe('gym');
});

it('caption words match whole, accent- and case-insensitively', () => {
  expect(pick({ caption: 'Best FÓOTBALL skills' }).categoryId).toBe('fb');
  expect(pick({ caption: 'gymnastics at home' })).toEqual({ categoryId: 'other', matched: false });
});

it('a category with no keywords matches on its name', () => {
  expect(pick({ caption: 'football tricks' }).categoryId).toBe('fb');
});

it('highest score wins; ties go to the earliest position', () => {
  expect(pick({ caption: 'football workout' }).categoryId).toBe('gym');
  expect(pick({ hashtags: ['football'], caption: 'workout' }).categoryId).toBe('fb');
});

it('collection names score like hashtags', () => {
  expect(pick({ collections: ['Football clips'], caption: 'workout' }).categoryId).toBe('fb');
});

it('no match goes to Other', () => {
  expect(pick({ caption: 'sunset' })).toEqual({ categoryId: 'other', matched: false });
});

it('never picks Other by its name', () => {
  expect(pick({ caption: 'other stuff', hashtags: ['other'] })).toEqual({ categoryId: 'other', matched: false });
});
