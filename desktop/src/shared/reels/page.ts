import type { Reel } from '../channels';

/** The folder pages made from reels go in (found by name, ignoring case; made when missing). */
export const REELS_FOLDER = 'Reels';
const TITLE_MAX = 60;

/** The caption's first line without hashtags, cut at a word near 60 characters; else who posted it. */
export function reelPageTitle(r: Pick<Reel, 'caption' | 'creator'>): string {
  const line = (r.caption.split('\n').find((l) => l.replace(/#[\p{L}\p{N}_]+/gu, '').trim()) ?? '')
    .replace(/#[\p{L}\p{N}_]+/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!line) return r.creator ? `Reel by @${r.creator}` : 'Saved reel';
  if (line.length <= TITLE_MAX) return line;
  const cut = line.slice(0, TITLE_MAX);
  const space = cut.lastIndexOf(' ');
  return `${(space > TITLE_MAX / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** A page's markdown for a reel: who posted it, the link, the caption quoted, then the transcript (when there is one). */
export function reelPageBody(r: Pick<Reel, 'url' | 'creator' | 'creatorName' | 'caption' | 'transcript'>): string {
  const who = r.creator ? `[@${r.creator}](https://www.instagram.com/${encodeURIComponent(r.creator)}/)` : '';
  const lines = [[who, r.creatorName].filter(Boolean).join(' · '), `[Open on Instagram](${r.url})`].filter(Boolean);
  const parts = [lines.join('\n\n')];
  const caption = r.caption.trim();
  if (caption) parts.push(caption.split('\n').map((l) => `> ${l}`.trimEnd()).join('\n'));
  if (r.transcript !== null) parts.push(`## Transcript\n\n${r.transcript.trim() || '_No speech._'}`);
  return `${parts.join('\n\n')}\n`;
}
