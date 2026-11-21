import { expect, it } from 'vitest';
import { REEL_THUMB_RE, reelThumbUrl } from '../../../src/shared/reels/thumb-url';

it('names a reel thumbnail by its shortcode', () => {
  expect(reelThumbUrl('De7CMi-D5oU')).toBe('vn-reel://De7CMi-D5oU.jpg');
});

it('accepts only shortcode.jpg names', () => {
  expect(REEL_THUMB_RE.test('De7CMi-D5oU.jpg')).toBe(true);
  expect(REEL_THUMB_RE.test('Dc_9p4X.jpg')).toBe(true);
  expect(REEL_THUMB_RE.test('..%2Fsecrets.jpg')).toBe(false);
  expect(REEL_THUMB_RE.test('abc.png')).toBe(false);
  expect(REEL_THUMB_RE.test('ab.jpg')).toBe(false);
});
