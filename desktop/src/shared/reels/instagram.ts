// Reads the user's saved posts the way Instagram's website does for its Saved tab, from inside an instagram.com page
// in that account's session. Unofficial: see docs/superpowers/specs/2026-11-22-reels-instagram-accounts-design.md.
import type { ReelFetchKind } from '../channels';

/** A saved post as read from Instagram, before it joins the library. */
export type ParsedReel = {
  shortcode: string;
  url: string;
  creator: string;
  creatorName: string;
  caption: string;
  hashtags: string[];
  savedAt: number;
};

/** The web app's id, sent by instagram.com's own pages with every API request. */
export const IG_APP_ID = '936619743392459';

/** One API answer. `status` is 0 for an opaque redirect (logged out, Instagram sends the request to its login page). */
export type IgResponse = { status: number; json: unknown };
export type FetchKind = ReelFetchKind;
export type FetchOutcome = { kind: FetchKind; found: number };

const SAVED = '/api/v1/feed/saved/posts/';
const MAX_PAGES = 500;
const MAX_COLLECTION_PAGES = 100;
const HASHTAG_RE = /#([\p{L}\p{N}_]+)/gu;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const withCursor = (path: string, next: string | null) =>
  next === null ? path : `${path}${path.includes('?') ? '&' : '?'}max_id=${encodeURIComponent(next)}`;

function nextCursor(json: Record<string, unknown>): string | null {
  return json.more_available === true && typeof json.next_max_id === 'string' && json.next_max_id ? json.next_max_id : null;
}

function readMedia(raw: unknown, savedAt: number): ParsedReel | null {
  const m = isObj(raw) && isObj(raw.media) ? raw.media : null;
  const code = m && str(m.code);
  if (!m || !code || !/^[A-Za-z0-9_-]{1,40}$/.test(code)) return null;
  const caption = isObj(m.caption) ? str(m.caption.text) : '';
  const user = isObj(m.user) ? m.user : {};
  return {
    shortcode: code,
    url: `https://www.instagram.com/${m.product_type === 'clips' ? 'reel' : 'p'}/${code}/`,
    creator: str(user.username),
    creatorName: str(user.full_name),
    caption,
    hashtags: [...new Set([...caption.matchAll(HASHTAG_RE)].map((x) => x[1]))],
    savedAt,
  };
}

/** A saved-posts page, newest saved first. Instagram gives no saved date: `stampFrom` counts down, one ms a post. */
export function parseSavedPage(json: unknown, stampFrom: number): { posts: ParsedReel[]; next: string | null } {
  if (!isObj(json) || !Array.isArray(json.items)) return { posts: [], next: null };
  const posts: ParsedReel[] = [];
  for (const item of json.items) {
    const p = readMedia(item, stampFrom - posts.length);
    if (p) posts.push(p);
  }
  return { posts, next: nextCursor(json) };
}

/** An account's name when Instagram wouldn't say it at sign-in; looked up again on the next fetch. */
export const UNKNOWN_USERNAME = 'Instagram account';
/** The signed-in user's own settings form: the one place that still names them (users/<id>/info/ answers 429). */
export const SELF_PATH = '/api/v1/accounts/edit/web_form_data/';

/** The username from the settings form, and nothing else from it (it carries email and phone too). */
export function usernameFromSelf(json: unknown): string | null {
  const form = isObj(json) && isObj(json.form_data) ? json.form_data : null;
  return (form && str(form.username)) || null;
}

const CODE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** A post's media id: its shortcode read as base 64 (the first 11 characters; a private post's code runs on). */
export function mediaIdOf(shortcode: string): string {
  return [...shortcode.slice(0, 11)].reduce((n, c) => n * 64n + BigInt(Math.max(0, CODE_ALPHABET.indexOf(c))), 0n).toString();
}

/** The biggest video file in a media-info answer, or null (a photo, or nothing usable). */
export function videoFromInfo(json: unknown): string | null {
  const item = isObj(json) && Array.isArray(json.items) && isObj(json.items[0]) ? json.items[0] : null;
  const versions = item && Array.isArray(item.video_versions) ? item.video_versions.filter(isObj) : [];
  const size = (v: Record<string, unknown>) => (Number(v.width) || 0) * (Number(v.height) || 0);
  const best = versions.filter((v) => str(v.url)).sort((a, b) => size(b) - size(a))[0];
  return best ? str(best.url) : null;
}

/** The biggest still image in a media-info answer (a carousel's first slide) and whether the post is a video, or null. */
export function posterFromInfo(json: unknown): { url: string; media: 'video' | 'image' } | null {
  const item = isObj(json) && Array.isArray(json.items) && isObj(json.items[0]) ? json.items[0] : null;
  if (!item) return null;
  const slide = Array.isArray(item.carousel_media) && isObj(item.carousel_media[0]) ? item.carousel_media[0] : null;
  const images = isObj(item.image_versions2) ? item.image_versions2 : slide && isObj(slide.image_versions2) ? slide.image_versions2 : null;
  const candidates = images && Array.isArray(images.candidates) ? images.candidates.filter(isObj) : [];
  const size = (v: Record<string, unknown>) => (Number(v.width) || 0) * (Number(v.height) || 0);
  const best = candidates.filter((v) => str(v.url)).sort((a, b) => size(b) - size(a))[0];
  if (!best) return null;
  return { url: str(best.url), media: Array.isArray(item.video_versions) && item.video_versions.length ? 'video' : 'image' };
}

/** null when the answer is a usable page. */
export function classifyFailure(res: IgResponse): Exclude<FetchKind, 'done' | 'offline'> | null {
  const body = isObj(res.json) ? res.json : null;
  const message = body ? str(body.message) : '';
  if (res.status === 0 || (res.status >= 300 && res.status < 400)) return 'signed-out';
  if (message === 'checkpoint_required' || message === 'challenge_required' || (body && 'checkpoint_url' in body)) return 'checkpoint';
  if (message === 'login_required' || res.status === 401 || res.status === 403) return 'signed-out';
  if (res.status === 429) return 'rate-limited';
  if (res.status >= 400 || !body) return 'error';
  return null;
}

export type FetchDeps = {
  get(path: string): Promise<IgResponse>;
  /** The pause between pages (a person scrolling, not a crawler). */
  wait(): Promise<void>;
  /** Whether this account had already saved every one of these. */
  known(shortcodes: string[]): boolean;
  onPage(posts: ParsedReel[]): void;
  /** A later fetch: stop at the first page this account had saved already. */
  incremental: boolean;
  now(): number;
};

/** Every saved post, page by page; each page is handed on as it arrives, so a stopped run keeps what it got. */
export async function fetchSaved(d: FetchDeps): Promise<FetchOutcome> {
  const start = d.now();
  let found = 0;
  let next: string | null = null;
  for (let n = 0; n < MAX_PAGES; n++) {
    let res: IgResponse;
    try {
      res = await d.get(withCursor(SAVED, next));
    } catch {
      return { kind: 'offline', found };
    }
    const failure = classifyFailure(res);
    if (failure) return { kind: failure, found };
    const parsed = parseSavedPage(res.json, start - found);
    const seenBefore = d.incremental && d.known(parsed.posts.map((p) => p.shortcode));
    d.onPage(parsed.posts);
    found += parsed.posts.length;
    if (seenBefore || parsed.next === null) return { kind: 'done', found };
    next = parsed.next;
    await d.wait();
  }
  return { kind: 'done', found };
}

/** Pages of one list until it ends, ach says stop, the limit, or a failure (false). */
async function readPages(get: FetchDeps['get'], wait: FetchDeps['wait'], path: string, each: (json: Record<string, unknown>) => boolean | void) {
  let next: string | null = null;
  for (let n = 0; n < MAX_COLLECTION_PAGES; n++) {
    if (n > 0) await wait();
    const res = await get(withCursor(path, next));
    if (classifyFailure(res) || !isObj(res.json)) return false;
    const stop = each(res.json);
    next = nextCursor(res.json);
    if (stop || next === null) return true;
  }
  return true;
}

/** Pressing Instagram's own Remove (unsave) button on a post: done, already not saved, signed out, or anything else. */
export type UnsaveOutcome = 'unsaved' | 'not-saved' | 'signed-out' | 'failed';

/** One of the user's collections on Instagram. */
export type IgCollection = { id: string; name: string };

const COLLECTION_LINK = /\/saved\/([^/]+)\/(\d+)\/?$/;

/**
 * The collections on the user's Saved page, from its links (`/<user>/saved/<slug>/<id>/`, labelled with the name
 * as shown): the API's collection list is gone (404), and the site lists them over GraphQL. Each id once.
 */
export function collectionsFromLinks(links: { href: string; label: string }[]): IgCollection[] {
  const out: IgCollection[] = [];
  for (const l of links) {
    const m = COLLECTION_LINK.exec(l.href);
    if (!m || out.some((c) => c.id === m[2])) continue;
    let slug = m[1];
    try {
      slug = decodeURIComponent(slug);
    } catch {
      // As it is.
    }
    out.push({ id: m[2], name: l.label.trim() || slug });
  }
  return out;
}

/**
 * shortcode → the names of these collections it's in. Best effort: any failure keeps what was read and stops. A
 * collection is read until a page whose reels are all recorded in it already (known).
 */
export async function fetchCollections(
  list: IgCollection[],
  get: FetchDeps['get'],
  wait: FetchDeps['wait'],
  known: (collection: string, shortcodes: string[]) => boolean = () => false,
): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  try {
    for (const c of list) {
      await wait();
      const done = await readPages(get, wait, `/api/v1/feed/collection/${c.id}/posts/`, (json) => {
        const posts = parseSavedPage(json, 0).posts;
        for (const p of posts) {
          const names = out.get(p.shortcode) ?? [];
          if (!names.includes(c.name)) names.push(c.name);
          out.set(p.shortcode, names);
        }
        return posts.length > 0 && known(c.name, posts.map((p) => p.shortcode));
      });
      if (!done) return out;
    }
  } catch {
    // Offline part-way: what was read stands.
  }
  return out;
}
