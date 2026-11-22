import type { Reel } from '../channels';

const DAY_MS = 24 * 60 * 60_000;
/** The Monday notification waits until this hour (local time). */
export const DIGEST_HOUR = 9;

/** The last 7 days of saved reels, and how many are still waiting to be watched overall. */
export type ReelDigest = { saved: number; savedUnwatched: number; transcribed: number; unwatched: number };

export function weekDigest(reels: Reel[], now: number): ReelDigest {
  const week = reels.filter((r) => r.savedAt > now - 7 * DAY_MS);
  return {
    saved: week.length,
    savedUnwatched: week.filter((r) => r.watchedAt === null).length,
    transcribed: week.filter((r) => r.transcript !== null).length,
    unwatched: reels.filter((r) => r.watchedAt === null).length,
  };
}

/** This week's Monday (local), as YYYY-MM-DD: the week the notification was last shown for. */
export function digestWeek(now: number): string {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Once a week: from Monday at DIGEST_HOUR on (a PC off on Monday shows it the next time it's on that week). */
export function digestDue(now: number, lastWeek: string | null): boolean {
  const d = new Date(now);
  const monday = d.getDay() === 1;
  return digestWeek(now) !== lastWeek && !(monday && d.getHours() < DIGEST_HOUR);
}

const reels = (n: number) => `${n} reel${n === 1 ? '' : 's'}`;

/** "14 reels saved last week · 11 not watched yet", or null when there's nothing to say. */
export function digestText(d: ReelDigest): string | null {
  if (d.saved === 0) return d.unwatched ? `No new saves last week · ${reels(d.unwatched)} still not watched` : null;
  const parts = [`${reels(d.saved)} saved last week`];
  parts.push(d.savedUnwatched ? `${d.savedUnwatched} not watched yet` : 'all watched');
  if (d.unwatched > d.savedUnwatched) parts.push(`${d.unwatched} not watched in all`);
  return parts.join(' · ');
}
