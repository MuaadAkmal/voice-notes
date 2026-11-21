import { expect, it } from 'vitest';
import { canAutoSort } from '../../../src/shared/reels/plan';

it('auto-sort is for the Standard and Pro plans only', () => {
  expect(canAutoSort(null)).toBe(false);
  expect(canAutoSort('free')).toBe(false);
  expect(canAutoSort('weird')).toBe(false);
  expect(canAutoSort('standard')).toBe(true);
  expect(canAutoSort('pro')).toBe(true);
});
