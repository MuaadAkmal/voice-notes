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
