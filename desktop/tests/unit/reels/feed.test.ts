import { expect, it } from 'vitest';
import { loopedBack, nextSpeed, readSpeed, shouldSkip } from '../../../src/shared/reels/feed';

it('a reel reached by the previous one ending is skipped when it is gone from Instagram', () => {
  expect(shouldSkip({ kind: 'gone' }, 'auto')).toBe(true);
});

it('a licensed-music reel is not skipped: it plays on Instagram’s own page in the feed', () => {
  expect(shouldSkip({ kind: 'none' }, 'auto')).toBe(false);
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

it('Instagram loops a reel: jumping from its last moments back to the start counts as the end', () => {
  expect(loopedBack(29.6, 0.2, 30)).toBe(true);
  expect(loopedBack(10, 0.2, 30)).toBe(false); // a seek back by hand
  expect(loopedBack(29.6, 29.9, 30)).toBe(false);
  expect(loopedBack(0, 0, 0)).toBe(false); // not loaded
});

it('the speed button steps 1×, 1.5×, 2× and back to 1×', () => {
  expect([nextSpeed(1), nextSpeed(1.5), nextSpeed(2)]).toEqual([1.5, 2, 1]);
  expect(nextSpeed(3)).toBe(1);
});

it('a remembered speed is used only when it is one of the player’s', () => {
  expect([readSpeed('1.5'), readSpeed('2'), readSpeed('1')]).toEqual([1.5, 2, 1]);
  expect([readSpeed(null), readSpeed('3'), readSpeed('fast'), readSpeed('')]).toEqual([1, 1, 1, 1]);
});
