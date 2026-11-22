import type { ReelVideo } from '../channels';

/**
 * Playing on by itself, the feed passes over reels deleted from Instagram. Licensed-music reels (`none`) play on
 * Instagram's own page in the feed. One the user scrolled to stays put, so its Open on Instagram button is there.
 */
export function shouldSkip(video: ReelVideo, arrivedBy: 'auto' | 'user'): boolean {
  return arrivedBy === 'auto' && video.kind === 'gone';
}

/** Instagram's page loops a reel instead of ending it: from its last moments back to the start counts as the end. */
export function loopedBack(previous: number, now: number, duration: number): boolean {
  return duration > 0 && previous >= duration - 1.5 && now < 1.5 && now < previous;
}

/** The player's speeds, in the order its button steps through them. */
export const SPEEDS = [1, 1.5, 2] as const;

/** The next speed after this one (back to 1× after the fastest; anything unknown starts again at 1×). */
export function nextSpeed(speed: number): number {
  const at = SPEEDS.indexOf(speed as (typeof SPEEDS)[number]);
  return at === -1 ? SPEEDS[0] : SPEEDS[(at + 1) % SPEEDS.length];
}

/** A remembered speed, or 1× when it's missing or not one of the player's. */
export function readSpeed(raw: string | null): number {
  const n = Number(raw);
  return (SPEEDS as readonly number[]).includes(n) ? n : 1;
}
