import { expect, it } from 'vitest';
import { classifyFailure, collectionsFromLinks, fetchCollections, fetchSaved, mediaIdOf, parseSavedPage, usernameFromSelf, videoFromInfo, type IgResponse } from '../../../src/shared/reels/instagram';

const media = (code: string, m: Record<string, unknown> = {}) => ({
  media: {
    code,
    product_type: 'clips',
    caption: { text: `Caption of ${code} #Gym #legs_day #Gym` },
    user: { username: `u_${code}`, full_name: `User ${code}` },
    ...m,
  },
});
const page = (codes: string[], next: string | null) => ({
  items: codes.map((c) => media(c)),
  more_available: next !== null,
  next_max_id: next ?? undefined,
  status: 'ok',
});
const ok = (json: unknown): IgResponse => ({ status: 200, json });

it('reads a saved page: link by kind, caption, hashtags, creator, newest first', () => {
  const json = {
    items: [
      media('REEL1'),
      media('PHOTO1', { product_type: 'feed', caption: null, user: { username: 'snap' } }),
      { media: { caption: { text: 'no code' } } },
      'junk',
    ],
    more_available: true,
    next_max_id: 'cursor2',
  };
  const { posts, next } = parseSavedPage(json, 10_000);
  expect(next).toBe('cursor2');
  expect(posts).toEqual([
    {
      shortcode: 'REEL1',
      url: 'https://www.instagram.com/reel/REEL1/',
      creator: 'u_REEL1',
      creatorName: 'User REEL1',
      caption: 'Caption of REEL1 #Gym #legs_day #Gym',
      hashtags: ['Gym', 'legs_day'],
      savedAt: 10_000,
    },
    { shortcode: 'PHOTO1', url: 'https://www.instagram.com/p/PHOTO1/', creator: 'snap', creatorName: '', caption: '', hashtags: [], savedAt: 9_999 },
  ]);
  expect(parseSavedPage({ items: [], more_available: false, next_max_id: 'x' }, 0).next).toBeNull();
  expect(parseSavedPage(null, 0)).toEqual({ posts: [], next: null });
});

it('tells a signed-out session, a check, a slow-down and other failures apart', () => {
  expect(classifyFailure(ok(page([], null)))).toBeNull();
  // Logged out, Instagram redirects the request to its login page (an opaque redirect: status 0).
  expect(classifyFailure({ status: 0, json: null })).toBe('signed-out');
  expect(classifyFailure({ status: 302, json: null })).toBe('signed-out');
  expect(classifyFailure({ status: 401, json: { message: 'login_required', status: 'fail' } })).toBe('signed-out');
  expect(classifyFailure({ status: 200, json: { message: 'login_required', status: 'fail' } })).toBe('signed-out');
  expect(classifyFailure({ status: 400, json: { message: 'checkpoint_required', checkpoint_url: '/challenge/' } })).toBe('checkpoint');
  expect(classifyFailure({ status: 400, json: { message: 'challenge_required' } })).toBe('checkpoint');
  expect(classifyFailure({ status: 429, json: null })).toBe('rate-limited');
  expect(classifyFailure({ status: 500, json: null })).toBe('error');
  expect(classifyFailure({ status: 200, json: 'not json' })).toBe('error');
});

type Run = { paths: string[]; pages: string[][]; waits: number };
const run = async (responses: (IgResponse | Error)[], opts: { incremental?: boolean; known?: (codes: string[]) => boolean } = {}) => {
  const seen: Run = { paths: [], pages: [], waits: 0 };
  const outcome = await fetchSaved({
    get: async (p) => {
      seen.paths.push(p);
      const r = responses.shift()!;
      if (r instanceof Error) throw r;
      return r;
    },
    wait: async () => void seen.waits++,
    known: opts.known ?? (() => false),
    onPage: (posts) => seen.pages.push(posts.map((x) => x.shortcode)),
    incremental: opts.incremental ?? false,
    now: () => 1_000_000,
  });
  return { outcome, ...seen };
};

it('pages through every saved reel, waiting between pages', async () => {
  const r = await run([ok(page(['A', 'B'], 'c2')), ok(page(['C'], 'c 3')), ok(page(['D'], null))]);
  expect(r.outcome).toEqual({ kind: 'done', found: 4 });
  expect(r.paths).toEqual(['/api/v1/feed/saved/posts/', '/api/v1/feed/saved/posts/?max_id=c2', '/api/v1/feed/saved/posts/?max_id=c%203']);
  expect(r.pages).toEqual([['A', 'B'], ['C'], ['D']]);
  expect(r.waits).toBe(2);
});

it('saved dates keep counting down across pages, so the order holds', async () => {
  const stamps: number[] = [];
  await fetchSaved({
    get: (() => {
      const rs = [ok(page(['A', 'B'], 'c2')), ok(page(['C'], null))];
      return async () => rs.shift()!;
    })(),
    wait: async () => {},
    known: () => false,
    onPage: (posts) => stamps.push(...posts.map((p) => p.savedAt)),
    incremental: false,
    now: () => 1_000_000,
  });
  expect(stamps).toEqual([1_000_000, 999_999, 999_998]);
});

it('a later fetch stops at the first page this account had saved already, and still records it', async () => {
  const known = (codes: string[]) => codes.includes('B');
  const r = await run([ok(page(['N1'], 'c2')), ok(page(['B'], 'c3')), ok(page(['OLD'], null))], { incremental: true, known });
  expect(r.outcome).toEqual({ kind: 'done', found: 2 });
  expect(r.pages).toEqual([['N1'], ['B']]);
  // A first fetch reads everything, whatever is known.
  const full = await run([ok(page(['N1'], 'c2')), ok(page(['B'], 'c3')), ok(page(['OLD'], null))], { known });
  expect(full.pages).toEqual([['N1'], ['B'], ['OLD']]);
});

it('stops with what it found when Instagram signs out, checks, slows down, or the network drops', async () => {
  expect((await run([ok(page(['A'], 'c2')), { status: 429, json: null }])).outcome).toEqual({ kind: 'rate-limited', found: 1 });
  expect((await run([{ status: 0, json: null }])).outcome).toEqual({ kind: 'signed-out', found: 0 });
  expect((await run([{ status: 400, json: { message: 'checkpoint_required' } }])).outcome).toEqual({ kind: 'checkpoint', found: 0 });
  expect((await run([ok(page(['A'], 'c2')), new Error('Failed to fetch')])).outcome).toEqual({ kind: 'offline', found: 1 });
});

it('gives up after the page limit rather than paging forever', async () => {
  const forever = Array.from({ length: 600 }, (_, i) => ok(page([`R${i}`], `c${i + 1}`)));
  const r = await run(forever);
  expect(r.outcome.kind).toBe('done');
  expect(r.pages.length).toBe(500);
});

it('reads collections and the reels in each, best effort', async () => {
  const list = [
    { id: '17', name: 'Gym' },
    { id: '18', name: 'Food' },
  ];
  const responses: Record<string, IgResponse> = {
    '/api/v1/feed/collection/17/posts/': ok(page(['A', 'B'], 'n')),
    '/api/v1/feed/collection/17/posts/?max_id=n': ok(page(['C'], null)),
    '/api/v1/feed/collection/18/posts/': ok(page(['A'], null)),
  };
  const map = await fetchCollections(list, async (p) => responses[p] ?? { status: 404, json: null }, async () => {});
  expect(Object.fromEntries(map)).toEqual({ A: ['Gym', 'Food'], B: ['Gym'], C: ['Gym'] });
  // A failure part-way keeps what was read.
  const partial = await fetchCollections(list, async (p) => (p.includes('/18/') ? { status: 429, json: null } : responses[p]), async () => {});
  expect(Object.fromEntries(partial)).toEqual({ A: ['Gym'], B: ['Gym'], C: ['Gym'] });
  expect((await fetchCollections(list, async () => { throw new Error('offline'); }, async () => {})).size).toBe(0);
});

it('a later read of a collection stops at the first page already recorded in it', async () => {
  const responses: Record<string, IgResponse> = {
    '/api/v1/feed/collection/17/posts/': ok(page(['NEW01'], 'n')),
    '/api/v1/feed/collection/17/posts/?max_id=n': ok(page(['OLD01'], 'm')),
    '/api/v1/feed/collection/17/posts/?max_id=m': ok(page(['OLD02'], null)),
  };
  const asked: string[] = [];
  const map = await fetchCollections(
    [{ id: '17', name: 'Gym' }],
    async (p) => (asked.push(p), responses[p]),
    async () => {},
    (name, codes) => name === 'Gym' && codes.includes('OLD01'),
  );
  expect(Object.fromEntries(map)).toEqual({ NEW01: ['Gym'], OLD01: ['Gym'] });
  expect(asked).not.toContain('/api/v1/feed/collection/17/posts/?max_id=m');
});

it('a shortcode is its media id in base 64, past what a JS number holds', () => {
  expect(mediaIdOf('B__')).toBe('8191');
  expect(mediaIdOf('Dcrg9BrOhGX')).toBe('3975416027259998615');
  // A private post's code has its id in the first 11 characters.
  expect(mediaIdOf('Dcrg9BrOhGXabcdefghijklmnopqrstu')).toBe('3975416027259998615');
});

it('reads the biggest video file from a media-info answer', () => {
  const json = {
    items: [{ video_versions: [{ width: 480, height: 854, url: 'https://a/small.mp4' }, { width: 720, height: 1280, url: 'https://a/big.mp4' }] }],
  };
  expect(videoFromInfo(json)).toBe('https://a/big.mp4');
  expect(videoFromInfo({ items: [{ image_versions2: {} }] })).toBeNull();
  expect(videoFromInfo({ items: [{ video_versions: [{ url: 7 }] }] })).toBeNull();
  expect(videoFromInfo(null)).toBeNull();
});

it('reads only the username from the account-settings answer', () => {
  expect(usernameFromSelf({ form_data: { username: 'alice', email: 'a@b.c' } })).toBe('alice');
  expect(usernameFromSelf({ form_data: { username: '' } })).toBeNull();
  expect(usernameFromSelf({ message: 'login_required' })).toBeNull();
  expect(usernameFromSelf(null)).toBeNull();
});

it('reads the collections from the Saved page’s links: id from the link, name as shown', () => {
  expect(
    collectionsFromLinks([
      { href: '/me/saved/gymn/1336678001867729/', label: 'gymn' },
      { href: '/me/saved/football/1814372923205023/', label: ' Football ' },
      { href: '/me/saved/football/1116838887784941/', label: 'Football' },
      { href: '/me/saved/football/1814372923205023/', label: 'Football' },
      { href: '/me/saved/all-posts/', label: 'All posts' },
      { href: '/me/saved/skills/2652522485177165/', label: '' },
      { href: '/p/ABC/', label: 'a post' },
    ]),
  ).toEqual([
    { id: '1336678001867729', name: 'gymn' },
    { id: '1814372923205023', name: 'Football' },
    { id: '1116838887784941', name: 'Football' },
    { id: '2652522485177165', name: 'skills' },
  ]);
});
