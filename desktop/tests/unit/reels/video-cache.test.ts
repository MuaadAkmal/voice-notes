import { expect, it } from 'vitest';
import { isReelVideoUrl, VideoCache, withoutReferer } from '../../../src/main/reels/video-cache';
import type { ReelVideo } from '../../../src/shared/channels';

const ok = (url = 'https://instagram.fblr22-1.fna.fbcdn.net/o1/v/t2/f2/m86/AQM.mp4?oe=6B03BA3F'): ReelVideo => ({ kind: 'ok', url });

it('accepts only https links on Instagram and Facebook video hosts', () => {
  expect(isReelVideoUrl('https://instagram.fblr22-1.fna.fbcdn.net/o1/v/x.mp4')).toBe(true);
  expect(isReelVideoUrl('https://scontent.cdninstagram.com/v/x.mp4')).toBe(true);
  expect(isReelVideoUrl('http://instagram.fblr22-1.fna.fbcdn.net/x.mp4')).toBe(false);
  expect(isReelVideoUrl('https://evil.com/fbcdn.net/x.mp4')).toBe(false);
  expect(isReelVideoUrl('https://fbcdn.net.evil.com/x.mp4')).toBe(false);
  expect(isReelVideoUrl('blob:https://www.instagram.com/abc')).toBe(false);
  expect(isReelVideoUrl('not a url')).toBe(false);
});

// With a Referer, Instagram's video host redirects, and Chromium's player gives some of those up as a format error.
it('drops the Referer, whatever its case, and keeps the other headers', () => {
  expect(withoutReferer({ Referer: 'http://localhost:5173/', Range: 'bytes=0-' })).toEqual({ Range: 'bytes=0-' });
  expect(withoutReferer({ referer: 'http://localhost:5173/', Accept: '*/*' })).toEqual({ Accept: '*/*' });
  expect(withoutReferer({ Range: 'bytes=0-' })).toEqual({ Range: 'bytes=0-' });
});

it('asks once for two calls about the same reel at the same time', async () => {
  let calls = 0;
  const cache = new VideoCache(async () => (calls++, ok()), () => 0);
  const [a, b] = await Promise.all([cache.get('AAAAA'), cache.get('AAAAA')]);
  expect(a).toEqual(ok());
  expect(b).toEqual(ok());
  expect(calls).toBe(1);
});

it('keeps an answer for 30 minutes, then asks again (video links expire)', async () => {
  let now = 0;
  let calls = 0;
  const cache = new VideoCache(async () => (calls++, ok()), () => now);
  await cache.get('AAAAA');
  now = 29 * 60_000;
  await cache.get('AAAAA');
  expect(calls).toBe(1);
  now = 31 * 60_000;
  await cache.get('AAAAA');
  expect(calls).toBe(2);
});

it('never keeps an offline or failed answer', async () => {
  const answers: ReelVideo[] = [{ kind: 'offline' }, { kind: 'error' }, ok()];
  const cache = new VideoCache(async () => answers.shift()!, () => 0);
  expect(await cache.get('AAAAA')).toEqual({ kind: 'offline' });
  expect(await cache.get('AAAAA')).toEqual({ kind: 'error' });
  expect(await cache.get('AAAAA')).toEqual(ok());
});

it('loads one reel at a time: the hidden window has one page', async () => {
  let running = 0;
  let most = 0;
  const cache = new VideoCache(async () => {
    most = Math.max(most, ++running);
    await new Promise((r) => setTimeout(r, 5));
    running--;
    return ok();
  }, () => 0);
  await Promise.all(['AAAAA', 'BBBBB', 'CCCCC'].map((c) => cache.get(c)));
  expect(most).toBe(1);
});

it('a thrown resolve is an error, and the next reel still loads', async () => {
  const cache = new VideoCache(async (code) => {
    if (code === 'AAAAA') throw new Error('window gone');
    return ok();
  }, () => 0);
  expect(await cache.get('AAAAA')).toEqual({ kind: 'error' });
  expect(await cache.get('BBBBB')).toEqual(ok());
});
