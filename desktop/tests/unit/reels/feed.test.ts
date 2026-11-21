import { expect, it } from 'vitest';
import { shouldSkip } from '../../../src/shared/reels/feed';

it('a reel reached by the previous one ending is skipped when it has no video', () => {
  expect(shouldSkip({ kind: 'none' }, 'auto')).toBe(true);
  expect(shouldSkip({ kind: 'gone' }, 'auto')).toBe(true);
});

it('a reel the user scrolled to stays, video or not', () => {
  expect(shouldSkip({ kind: 'none' }, 'user')).toBe(false);
  expect(shouldSkip({ kind: 'gone' }, 'user')).toBe(false);
});

it('offline or failed reels are never skipped: the user should see why', () => {
  expect(shouldSkip({ kind: 'offline' }, 'auto')).toBe(false);
  expect(shouldSkip({ kind: 'error' }, 'auto')).toBe(false);
  expect(shouldSkip({ kind: 'ok', url: 'https://x.fbcdn.net/a.mp4' }, 'auto')).toBe(false);
});
