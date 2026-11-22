import type { ReelVideo } from '../../shared/channels';

// Instagram's video links are signed and expire (after days, by their `oe` stamp); half an hour stays well inside.
const KEEP_MS = 30 * 60_000;
const VIDEO_HOSTS = ['.fbcdn.net', '.cdninstagram.com'];

/** Only an https file on Instagram's own media hosts is handed to the dashboard's player (or fetched for a thumbnail). */
export function isReelVideoUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  return url.protocol === 'https:' && VIDEO_HOSTS.some((h) => url.hostname.endsWith(h));
}

/** The URL patterns of those hosts, for a session's webRequest filter. */
export const REEL_VIDEO_URL_PATTERNS = VIDEO_HOSTS.map((h) => `https://*${h}/*`);

/**
 * A video request's headers with no Referer. Sent one (as the dev dashboard on localhost does), Instagram's
 * host answers with a redirect to another host, and Chromium's player gives some of those up as a format error.
 */
export function withoutReferer(headers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(headers).filter(([name]) => name.toLowerCase() !== 'referer'));
}

/**
 * Video links per reel, read one reel at a time (the hidden window has one page), shared by concurrent asks
 * (the feed reads the next reel ahead) and kept for half an hour. Offline and failed answers aren't kept.
 */
export class VideoCache {
  private readonly kept = new Map<string, { video: ReelVideo; at: number }>();
  private readonly pending = new Map<string, Promise<ReelVideo>>();
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly resolve: (shortcode: string) => Promise<ReelVideo>,
    private readonly now: () => number,
  ) {}

  get(shortcode: string): Promise<ReelVideo> {
    const hit = this.kept.get(shortcode);
    if (hit && this.now() - hit.at < KEEP_MS) return Promise.resolve(hit.video);
    const waiting = this.pending.get(shortcode);
    if (waiting) return waiting;
    const run = this.queue
      .then(() => this.resolve(shortcode))
      .catch((): ReelVideo => ({ kind: 'error' }))
      .then((video) => {
        this.pending.delete(shortcode);
        if (video.kind !== 'offline' && video.kind !== 'error') this.kept.set(shortcode, { video, at: this.now() });
        return video;
      });
    this.queue = run;
    this.pending.set(shortcode, run);
    return run;
  }
}
