import { expect, it } from 'vitest';
import type { Reel, ReelAccountView, ReelFetchKind, ReelFetchResult } from '../../../src/shared/channels';
import { ReelsDigest } from '../../../src/main/reels/digest';
import { digestDue, digestText, digestWeek, weekDigest } from '../../../src/shared/reels/digest';

const DAY = 24 * 60 * 60_000;
// Local times, so the week math is the user's own.
const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime();
const MON_8 = at(2026, 11, 23, 8);
const MON_10 = at(2026, 11, 23, 10);

const reel = (r: Partial<Reel>): Reel => ({
  id: 'x', shortcode: 'x', url: '', creator: '', creatorName: '', caption: '', hashtags: [], collections: [],
  savedAt: 0, categoryId: 'other', sortedBy: 'auto', thumb: 'ready', media: 'video', accounts: [], transcript: null, watchedAt: null,
  ...r,
});

it('counts the last 7 days’ saves, the unwatched among them and overall, and the transcribed', () => {
  const now = MON_10;
  const d = weekDigest(
    [
      reel({ savedAt: now - DAY }),
      reel({ savedAt: now - 2 * DAY, watchedAt: 1, transcript: 'hi' }),
      reel({ savedAt: now - 6 * DAY, transcript: '' }),
      reel({ savedAt: now - 8 * DAY }),
      reel({ savedAt: now - 30 * DAY, watchedAt: 1 }),
    ],
    now,
  );
  expect(d).toEqual({ saved: 3, savedUnwatched: 2, transcribed: 2, unwatched: 3 });
});

it('a week is named by its Monday', () => {
  expect(digestWeek(at(2026, 11, 23))).toBe('2026-11-23'); // Monday
  expect(digestWeek(at(2026, 11, 29, 23))).toBe('2026-11-23'); // Sunday night
  expect(digestWeek(at(2026, 11, 30, 0))).toBe('2026-11-30');
  expect(digestWeek(at(2027, 1, 1))).toBe('2026-12-28'); // across the year
});

it('due once a week, from Monday 9:00 on (later in the week when the PC was off on Monday)', () => {
  expect(digestDue(MON_8, '2026-11-16')).toBe(false);
  expect(digestDue(MON_10, '2026-11-16')).toBe(true);
  expect(digestDue(MON_10, '2026-11-23')).toBe(false);
  expect(digestDue(at(2026, 11, 25), '2026-11-16')).toBe(true); // Wednesday, missed Monday
});

it('says what came in and what’s waiting, or nothing', () => {
  expect(digestText({ saved: 14, savedUnwatched: 11, transcribed: 0, unwatched: 11 })).toBe('14 reels saved last week · 11 not watched yet');
  expect(digestText({ saved: 1, savedUnwatched: 0, transcribed: 1, unwatched: 40 })).toBe('1 reel saved last week · all watched · 40 not watched in all');
  expect(digestText({ saved: 0, savedUnwatched: 0, transcribed: 0, unwatched: 5 })).toBe('No new saves last week · 5 reels still not watched');
  expect(digestText({ saved: 0, savedUnwatched: 0, transcribed: 0, unwatched: 0 })).toBeNull();
});

function setup(o: { enabled?: boolean; lastWeek?: string | null; accounts?: Partial<ReelAccountView>[]; answers?: Record<string, ReelFetchKind>; reels?: Reel[]; now?: number } = {}) {
  const log: string[] = [];
  let lastWeek = o.lastWeek === undefined ? '2026-11-16' : o.lastWeek;
  const digest = new ReelsDigest({
    now: () => o.now ?? MON_10,
    enabled: () => o.enabled ?? true,
    lastWeek: () => lastWeek,
    setLastWeek: (w) => void (lastWeek = w),
    accounts: async () => (o.accounts ?? [{ id: 'a', signedIn: true }]) as ReelAccountView[],
    fetch: async (id) => {
      log.push(`fetch ${id}`);
      return { kind: o.answers?.[id] ?? 'done' } as ReelFetchResult;
    },
    list: () => o.reels ?? [reel({ savedAt: MON_10 - DAY })],
    show: (text) => log.push(`show ${text}`),
    timers: { setTimeout, clearTimeout, setInterval, clearInterval },
  });
  return { digest, log, week: () => lastWeek };
}

it('on Monday morning: fetches each signed-in account’s new saves, then shows the digest once', async () => {
  const { digest, log, week } = setup({ accounts: [{ id: 'a', signedIn: true }, { id: 'b', signedIn: false }, { id: 'c', signedIn: true }] });
  expect(await digest.check()).toBe('1 reel saved last week · 1 not watched yet');
  expect(log).toEqual(['fetch a', 'fetch c', 'show 1 reel saved last week · 1 not watched yet']);
  expect(week()).toBe('2026-11-23');
  expect(await digest.check()).toBeNull();
  expect(log).toHaveLength(3);
});

it('stops fetching when Instagram limits or wants a check, and still shows what it has', async () => {
  const { digest, log } = setup({ accounts: [{ id: 'a', signedIn: true }, { id: 'b', signedIn: true }], answers: { a: 'rate-limited' } });
  await digest.check();
  expect(log).toEqual(['fetch a', 'show 1 reel saved last week · 1 not watched yet']);
});

it('switched off, not due yet, or nothing to say: no fetch, no notification', async () => {
  const off = setup({ enabled: false });
  expect(await off.digest.check()).toBeNull();
  const early = setup({ now: MON_8 });
  expect(await early.digest.check()).toBeNull();
  expect([...off.log, ...early.log]).toEqual([]);
  const quiet = setup({ reels: [] });
  expect(await quiet.digest.check()).toBeNull();
  expect(quiet.log).toEqual(['fetch a']);
  expect(quiet.week()).toBe('2026-11-23');
});

it('two checks at once are one run', async () => {
  const { digest, log } = setup();
  await Promise.all([digest.check(), digest.check()]);
  expect(log.filter((l) => l.startsWith('show'))).toHaveLength(1);
});

it('the very first check only notes the week: the first digest is next Monday, not at once', async () => {
  const { digest, log, week } = setup({ lastWeek: null, now: at(2026, 11, 22) }); // a Sunday
  expect(await digest.check()).toBeNull();
  expect(log).toEqual([]);
  expect(week()).toBe('2026-11-16');
});
