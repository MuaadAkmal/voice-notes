import type { TestApp } from './launch';

/** A saved post as Instagram's saved-posts API returns it (only what the app reads). */
export type FakePost = { code: string; caption?: string; username?: string };

/** One saved-posts page from the Instagram stand-in. */
export const igPage = (posts: FakePost[], more = false) => ({
  status: 200,
  json: {
    items: posts.map((p) => ({
      media: { code: p.code, product_type: 'clips', caption: { text: p.caption ?? '' }, user: { username: p.username ?? '' } },
    })),
    more_available: more,
    next_max_id: more ? 'next' : undefined,
  },
});

/** The next Instagram sign-in is `username`, whose saved reels (newest first) are `posts`. */
export async function nextSignIn(t: TestApp, username: string, posts: FakePost[]): Promise<void> {
  await t.app.evaluate(
    (_e, a) => {
      const ig = (globalThis as unknown as { __voiceNotes: Record<string, any> }).__voiceNotes.reels.instagram; // eslint-disable-line @typescript-eslint/no-explicit-any
      ig.signIns.push({ igUserId: a.username, username: a.username });
      ig.pages[a.username] = [a.page];
    },
    { username, page: igPage(posts) },
  );
}
