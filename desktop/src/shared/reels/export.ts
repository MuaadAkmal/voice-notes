// Reads Instagram's "Download your information" export (saved_posts.json, saved_collections.json).
// Labels come in the user's Instagram language, so items are read by position and shape; only "URL" is stable.

export type ParsedReel = {
  shortcode: string;
  url: string;
  creator: string;
  creatorName: string;
  caption: string;
  hashtags: string[];
  savedAt: number;
};

export class ExportFormatError extends Error {}

/** Meta writes UTF-8 bytes as Latin-1 escapes ("Ã©" for "é"); undo it. */
export function fixMojibake(s: string): string {
  // Text that already holds characters above U+00FF wasn't double-encoded.
  if (/[^\u0000-ÿ]/.test(s)) return s;
  return new TextDecoder().decode(Uint8Array.from(s, (c) => c.charCodeAt(0)));
}

const LINK_RE = /^https:\/\/(?:www\.)?instagram\.com\/(?:reel|reels|p)\/([A-Za-z0-9_-]+)/;

export function shortcodeFromUrl(url: string): string | null {
  return LINK_RE.exec(url)?.[1] ?? null;
}

type Field = { label?: unknown; value?: unknown; href?: unknown; dict?: unknown };

const str = (v: unknown) => (typeof v === 'string' ? fixMojibake(v) : '');
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** A block's entries: `{ dict: [ { dict: [fields…] } … ] }` → the inner field lists. */
const entries = (block: Field): Field[][] =>
  Array.isArray(block.dict) ? block.dict.map((e) => (isObj(e) && Array.isArray(e.dict) ? (e.dict as Field[]) : [])) : [];

function readItem(raw: unknown): ParsedReel | null {
  if (!isObj(raw) || !Array.isArray(raw.label_values)) return null;
  const values = raw.label_values.filter(isObj) as Field[];
  const linkAt = values.findIndex((v) => typeof v.href === 'string');
  if (linkAt < 0) return null;
  const url = str(values[linkAt].href);
  const shortcode = shortcodeFromUrl(url);
  if (!shortcode) return null;

  const rest = values.slice(linkAt + 1);
  const caption = rest.find((v) => !('dict' in v) && 'value' in v);
  const blocks = rest.filter((v) => Array.isArray(v.dict));
  // Hashtags: every entry holds exactly one field. Owner: an entry with a URL field and two more.
  const tags = blocks.find((b) => entries(b).length > 0 && entries(b).every((e) => e.length === 1));
  const owner = blocks
    .flatMap(entries)
    .find((e) => e.length >= 3 && e.some((f) => f.label === 'URL'));

  return {
    shortcode,
    url,
    creator: owner ? str(owner[owner.length - 1].value) : '',
    creatorName: owner ? str(owner[owner.length - 2].value) : '',
    caption: caption ? str(caption.value) : '',
    hashtags: tags ? entries(tags).map((e) => str(e[0].value)).filter(Boolean) : [],
    savedAt: typeof raw.timestamp === 'number' ? raw.timestamp * 1000 : 0,
  };
}

/** Every saved post with a link, first copy of a shortcode wins. Throws ExportFormatError when nothing usable is there. */
export function parseSavedPosts(json: unknown): ParsedReel[] {
  if (!Array.isArray(json)) throw new ExportFormatError("This isn't an Instagram saved posts file");
  const seen = new Set<string>();
  const out: ParsedReel[] = [];
  for (const raw of json) {
    const r = readItem(raw);
    if (!r || seen.has(r.shortcode)) continue;
    seen.add(r.shortcode);
    out.push(r);
  }
  if (out.length === 0) throw new ExportFormatError('No saved posts found in this file');
  return out;
}

/**
 * shortcode → collection names. The layout is unverified (a header record naming the collection, then its
 * items with links), so anything unexpected gives an empty map instead of an error.
 */
export function parseSavedCollections(json: unknown): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const list = isObj(json) ? Object.values(json).find(Array.isArray) : Array.isArray(json) ? json : undefined;
  if (!list) return out;
  let current: string | null = null;
  for (const rec of list) {
    const name = isObj(rec) && isObj(rec.string_map_data) ? rec.string_map_data.Name : undefined;
    if (!isObj(name)) continue;
    const code = typeof name.href === 'string' ? shortcodeFromUrl(name.href) : null;
    if (!code) {
      current = str(name.value) || null;
      continue;
    }
    if (!current) continue;
    const names = out.get(code) ?? [];
    if (!names.includes(current)) names.push(current);
    out.set(code, names);
  }
  return out;
}
