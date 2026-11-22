import type { Reel, ReelAccountView, ReelFetchResult } from '../../shared/channels';
import { digestDue, digestText, digestWeek, weekDigest } from '../../shared/reels/digest';

export const DIGEST_CHECK_MS = 30 * 60_000;
export const DIGEST_FIRST_CHECK_MS = 60_000;

type Deps = {
  now: () => number;
  /** The setting: the notification can be switched off. */
  enabled: () => boolean;
  /** The week it was last shown for, and saving it. */
  lastWeek: () => string | null;
  setLastWeek: (week: string) => void;
  accounts: () => Promise<ReelAccountView[]>;
  /** A fetch of an account's new saves (stops at the first page it already has). */
  fetch: (id: string) => Promise<ReelFetchResult>;
  list: () => Reel[];
  show: (text: string) => void;
  timers: { setTimeout: typeof setTimeout; clearTimeout: typeof clearTimeout; setInterval: typeof setInterval; clearInterval: typeof clearInterval };
};

/**
 * The Monday reels digest: once a week, from Monday morning on, each signed-in account's new saves are fetched (stopping
 * when Instagram limits or wants a check), then one notification says what came in and what's still not watched.
 */
export class ReelsDigest {
  private first: ReturnType<typeof setTimeout> | null = null;
  private every: ReturnType<typeof setInterval> | null = null;
  private running: Promise<string | null> | null = null;

  constructor(private readonly d: Deps) {}

  start(): void {
    this.first = this.d.timers.setTimeout(() => void this.check(), DIGEST_FIRST_CHECK_MS);
    this.every = this.d.timers.setInterval(() => void this.check(), DIGEST_CHECK_MS);
  }

  stop(): void {
    if (this.first) this.d.timers.clearTimeout(this.first);
    if (this.every) this.d.timers.clearInterval(this.every);
    this.first = this.every = null;
  }

  /** Shows the digest when it's due; the text shown (null: not due, off, or nothing to say). */
  check(): Promise<string | null> {
    this.running ??= this.run().finally(() => (this.running = null));
    return this.running;
  }

  private async run(): Promise<string | null> {
    const now = this.d.now();
    if (!this.d.enabled()) return null;
    // The very first check only notes the week: the first digest comes next Monday, not the moment the app updates
    // (with every reel already here counted as "this week").
    if (this.d.lastWeek() === null) {
      this.d.setLastWeek(digestWeek(now));
      return null;
    }
    if (!digestDue(now, this.d.lastWeek())) return null;
    // Marked first: a crash or a slow fetch can't show it twice.
    this.d.setLastWeek(digestWeek(now));
    for (const a of (await this.d.accounts().catch(() => [])).filter((x) => x.signedIn)) {
      const result = await this.d.fetch(a.id).catch(() => null);
      if (result && (result.kind === 'rate-limited' || result.kind === 'checkpoint')) break;
    }
    const text = digestText(weekDigest(this.d.list(), this.d.now()));
    if (text) this.d.show(text);
    return text;
  }
}
