import { expect, it } from 'vitest';
import { rangeSelect, toggle } from '../../../src/shared/reels/selection';

const order = ['a', 'b', 'c', 'd', 'e'];

it('toggle adds and removes one reel', () => {
  expect([...toggle(new Set(['a']), 'b')]).toEqual(['a', 'b']);
  expect([...toggle(new Set(['a', 'b']), 'a')]).toEqual(['b']);
});

it('shift-click adds the range from the anchor, either direction', () => {
  expect([...rangeSelect(order, 'b', 'd', new Set(['b']))].sort()).toEqual(['b', 'c', 'd']);
  expect([...rangeSelect(order, 'd', 'b', new Set(['d']))].sort()).toEqual(['b', 'c', 'd']);
  expect([...rangeSelect(order, 'b', 'c', new Set(['e']))].sort()).toEqual(['b', 'c', 'e']);
});

it('an anchor no longer shown selects just the clicked reel', () => {
  expect([...rangeSelect(order, 'zz', 'c', new Set(['a']))].sort()).toEqual(['a', 'c']);
  expect([...rangeSelect(order, null, 'c', new Set())]).toEqual(['c']);
});
