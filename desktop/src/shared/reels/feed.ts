import type { ReelVideo } from '../channels';

/**
 * Playing on by itself, the feed passes over reels with nothing to play (licensed music, deleted posts).
 * One the user scrolled to stays put, so its Open on Instagram button is there to press.
 */
export function shouldSkip(video: ReelVideo, arrivedBy: 'auto' | 'user'): boolean {
  return arrivedBy === 'auto' && (video.kind === 'none' || video.kind === 'gone');
}
