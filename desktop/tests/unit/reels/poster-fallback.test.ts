import { expect, it } from 'vitest';
import { withAccountPoster } from '../../../src/main/reels/poster-fallback';
import type { PosterResult } from '../../../src/main/reels/thumb-queue';

const JPEG = Buffer.from('jpeg');
const COVER = { url: 'https://scontent.cdninstagram.com/cover.jpg', media: 'video' as const };

function setup(first: PosterResult, cover: typeof COVER | 'rate-limited' | null, tile: PosterResult = { kind: 'ok', jpeg: JPEG, media: 'video' }) {
  const asked: string[] = [];
  const source = withAccountPoster({
    source: { fetch: async () => first },
    poster: async (code) => {
      asked.push(`poster ${code}`);
      return cover;
    },
    fromUrl: async (url, media) => {
      asked.push(`tile ${url} ${media}`);
      return tile;
    },
  });
  return { source, asked };
}

it('keeps the embed page’s poster when it has one', async () => {
  const { source, asked } = setup({ kind: 'ok', jpeg: JPEG, media: 'image' }, COVER);
  expect(await source.fetch('AAA01')).toEqual({ kind: 'ok', jpeg: JPEG, media: 'image' });
  expect(asked).toEqual([]);
});

it('asks a signed-in account when the embed page says gone or gives no poster', async () => {
  for (const first of [{ kind: 'gone' }, { kind: 'retry' }] as PosterResult[]) {
    const { source, asked } = setup(first, COVER);
    expect(await source.fetch('AAA01')).toEqual({ kind: 'ok', jpeg: JPEG, media: 'video' });
    expect(asked).toEqual(['poster AAA01', `tile ${COVER.url} video`]);
  }
});

it('offline or rate limited: straight back to the queue, Instagram isn’t asked again', async () => {
  for (const first of [{ kind: 'offline' }, { kind: 'retry', rateLimited: true }] as PosterResult[]) {
    const { source, asked } = setup(first, COVER);
    expect(await source.fetch('AAA01')).toEqual(first);
    expect(asked).toEqual([]);
  }
});

it('no account answer, or a failed download: the embed page’s answer stands', async () => {
  expect(await setup({ kind: 'gone' }, null).source.fetch('AAA01')).toEqual({ kind: 'gone' });
  expect(await setup({ kind: 'gone' }, COVER, { kind: 'retry' }).source.fetch('AAA01')).toEqual({ kind: 'gone' });
  // The image host limiting counts: the queue pauses.
  expect(await setup({ kind: 'gone' }, COVER, { kind: 'retry', rateLimited: true }).source.fetch('AAA01')).toEqual({ kind: 'retry', rateLimited: true });
});

it('the account being rate limited pauses the queue instead of marking the reel gone', async () => {
  const { source, asked } = setup({ kind: 'gone' }, 'rate-limited');
  expect(await source.fetch('AAA01')).toEqual({ kind: 'retry', rateLimited: true });
  expect(asked).toEqual(['poster AAA01']);
});
