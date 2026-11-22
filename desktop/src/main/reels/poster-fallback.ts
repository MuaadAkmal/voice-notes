import type { PosterResult, PosterSource } from './thumb-queue';

type Deps = {
  /** The public embed page's poster. */
  source: PosterSource;
  /** The reel's cover image through a signed-in Instagram account (media info), or null when none can say. */
  poster: (shortcode: string) => Promise<{ url: string; media: 'video' | 'image' } | 'rate-limited' | null>;
  /** That image file as a tile. */
  fromUrl: (url: string, media: 'video' | 'image') => Promise<PosterResult>;
};

/**
 * The embed page first; when it gives no poster (gone, or a plain retry) a signed-in account is asked. Offline and
 * rate limiting go straight back to the queue, which waits: asking Instagram again then would only make it worse.
 */
export function withAccountPoster(d: Deps): PosterSource {
  return {
    async fetch(shortcode) {
      const first = await d.source.fetch(shortcode);
      if (first.kind === 'ok' || first.kind === 'offline' || (first.kind === 'retry' && first.rateLimited)) return first;
      const found = await d.poster(shortcode).catch(() => null);
      if (found === 'rate-limited') return { kind: 'retry', rateLimited: true };
      if (!found) return first;
      const tile = await d.fromUrl(found.url, found.media).catch((): PosterResult => ({ kind: 'retry' }));
      return tile.kind === 'ok' || tile.kind === 'offline' || (tile.kind === 'retry' && tile.rateLimited) ? tile : first;
    },
  };
}
