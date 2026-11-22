import type { Reel } from '../../shared/channels';
import type { ReelStore } from '../store/reel-store';

export type PosterResult =
  | { kind: 'ok'; jpeg: Buffer; media: 'video' | 'image' }
  | { kind: 'gone' }
  | { kind: 'retry'; rateLimited?: boolean }
  | { kind: 'offline' };

export interface PosterSource {
  fetch(shortcode: string): Promise<PosterResult>;
}

export const GAP_MS = 3000;
export const BUSY_WAIT_MS = 10_000;
export const OFFLINE_WAIT_MS = 60_000;
export const RATE_LIMIT_PAUSE_MS = 15 * 60_000;
const RETRIES_BEFORE_PAUSE = 5;

type Deps = {
  store: Pick<ReelStore, 'nextPendingThumb' | 'setThumb' | 'thumbPath'>;
  source: PosterSource;
  writeFile: (p: string, b: Buffer) => void;
  /** Recording or dictating: the network and CPU are left alone. */
  busy: () => boolean;
  onThumb: (e: { id: string; thumb: Reel['thumb']; media: Reel['media'] }) => void;
  timers: { setTimeout: typeof setTimeout; clearTimeout: typeof clearTimeout };
};

/**
 * Loads reel thumbnails slowly, one at a time (spec, Thumbnail queue). Goes idle when nothing is pending;
 * kick() wakes it after an import. Offline waits without counting a try; rate limiting pauses 15 minutes, also without one.
 */
export class ThumbQueue {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private stopped = true;
  private retriesInRow = 0;

  constructor(private readonly d: Deps) {}

  start(): void {
    this.stopped = false;
    this.kick();
  }

  /** Starts an idle queue now; a queue already waiting or fetching keeps its own pace. */
  kick(): void {
    if (this.stopped || this.timer || this.running) return;
    this.schedule(0);
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) this.d.timers.clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(ms: number): void {
    this.timer = this.d.timers.setTimeout(() => {
      this.timer = null;
      void this.step();
    }, ms);
  }

  private async step(): Promise<void> {
    if (this.stopped) return;
    if (this.d.busy()) return this.schedule(BUSY_WAIT_MS);
    const next = this.d.store.nextPendingThumb();
    if (!next) return;

    this.running = true;
    let result: PosterResult;
    try {
      result = await this.d.source.fetch(next.shortcode);
    } catch {
      result = { kind: 'retry' };
    } finally {
      this.running = false;
    }
    if (this.stopped) return;

    switch (result.kind) {
      case 'ok':
        this.d.writeFile(this.d.store.thumbPath(next.shortcode), result.jpeg);
        this.d.store.setThumb(next.id, { thumb: 'ready', media: result.media });
        this.d.onThumb({ id: next.id, thumb: 'ready', media: result.media });
        this.retriesInRow = 0;
        return this.schedule(GAP_MS);
      case 'gone':
        this.d.store.setThumb(next.id, { thumb: 'gone' });
        this.d.onThumb({ id: next.id, thumb: 'gone', media: 'unknown' });
        this.retriesInRow = 0;
        return this.schedule(GAP_MS);
      case 'offline':
        return this.schedule(OFFLINE_WAIT_MS);
      case 'retry':
        // Instagram limiting us isn't the reel's fault: wait, without using up one of its tries.
        if (result.rateLimited) {
          this.retriesInRow = 0;
          return this.schedule(RATE_LIMIT_PAUSE_MS);
        }
        this.d.store.setThumb(next.id, { retry: true });
        this.retriesInRow++;
        if (this.retriesInRow >= RETRIES_BEFORE_PAUSE) {
          this.retriesInRow = 0;
          return this.schedule(RATE_LIMIT_PAUSE_MS);
        }
        return this.schedule(GAP_MS);
    }
  }
}
