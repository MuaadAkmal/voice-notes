import { expect, it } from 'vitest';
import { allowWebview, instagramReelUrl, LOGGED_OUT_PARTITION, viewPartition } from '../../../src/shared/reels/instagram-view';

const known = (p: string) => p === 'persist:ig-abc';

it('lets only an Instagram reel page attach, in a known account session or the logged-out one', () => {
  expect(instagramReelUrl('DcQMv-wzDWK')).toBe('https://www.instagram.com/reel/DcQMv-wzDWK/');
  expect(allowWebview('https://www.instagram.com/reel/DcQMv-wzDWK/', 'persist:ig-abc', known)).toBe(true);
  expect(allowWebview('https://www.instagram.com/reel/DcQMv-wzDWK/', LOGGED_OUT_PARTITION, known)).toBe(true);
  // Another session, the app's own, or none.
  expect(allowWebview('https://www.instagram.com/reel/DcQMv-wzDWK/', 'persist:ig-other', known)).toBe(false);
  expect(allowWebview('https://www.instagram.com/reel/DcQMv-wzDWK/', '', known)).toBe(false);
  expect(allowWebview('https://www.instagram.com/reel/DcQMv-wzDWK/', undefined, known)).toBe(false);
  // Any other page.
  for (const src of [
    'https://www.instagram.com/accounts/login/',
    'https://www.instagram.com/reel/DcQMv-wzDWK/?next=https://evil.com',
    'https://www.instagram.com.evil.com/reel/DcQMv-wzDWK/',
    'http://www.instagram.com/reel/DcQMv-wzDWK/',
    'https://evil.com/reel/DcQMv-wzDWK/',
    'file:///C:/x.html',
  ])
    expect(allowWebview(src, 'persist:ig-abc', known), src).toBe(false);
});

it('plays a reel in the session of an account that saved it, else any signed-in one, else logged out', () => {
  const accounts = [
    { id: 'a', partition: 'persist:ig-a', signedIn: true },
    { id: 'b', partition: 'persist:ig-b', signedIn: false },
    { id: 'c', partition: 'persist:ig-c', signedIn: true },
  ];
  expect(viewPartition(['c'], accounts)).toBe('persist:ig-c');
  expect(viewPartition(['b'], accounts)).toBe('persist:ig-a');
  expect(viewPartition([], accounts)).toBe('persist:ig-a');
  expect(viewPartition(['a'], [{ id: 'a', partition: 'persist:ig-a', signedIn: false }])).toBe(LOGGED_OUT_PARTITION);
  expect(viewPartition([], [])).toBe(LOGGED_OUT_PARTITION);
});
