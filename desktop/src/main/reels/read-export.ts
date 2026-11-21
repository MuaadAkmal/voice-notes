import fs from 'node:fs';
import path from 'node:path';
import { strFromU8, Unzip, UnzipInflate } from 'fflate';
import { ExportFormatError, parseSavedCollections, parseSavedPosts, type ParsedReel } from '../../shared/reels/export';

const POSTS = 'saved_posts.json';
const COLLECTIONS = 'saved_collections.json';
const MAX_DEPTH = 6;

type Found = { posts?: string; collections?: string };

/**
 * Streams the zip from disk and unpacks only the two saved files: a full export can be gigabytes of photos,
 * which must neither sit in memory nor hold up the main process.
 */
async function fromZip(file: string): Promise<Found> {
  const parts: { posts: Uint8Array[]; collections: Uint8Array[] } = { posts: [], collections: [] };
  const started = new Set<keyof Found>();
  const found: Found = {};
  let broken = false;
  const unzip = new Unzip((entry) => {
    const name = path.posix.basename(entry.name);
    const key = name === POSTS ? 'posts' : name === COLLECTIONS ? 'collections' : null;
    if (!key || started.has(key)) return;
    started.add(key);
    entry.ondata = (err, data, final) => {
      if (err) return void (broken = true);
      parts[key].push(data);
      if (final) found[key] = strFromU8(Buffer.concat(parts[key]));
    };
    entry.start();
  });
  unzip.register(UnzipInflate);
  try {
    for await (const chunk of fs.createReadStream(file)) unzip.push(chunk as Uint8Array);
    unzip.push(new Uint8Array(0), true);
  } catch {
    broken = true;
  }
  // A damaged zip that still held the posts imports; one that didn't says it couldn't be read.
  if (broken && found.posts === undefined) throw new ExportFormatError("This zip couldn't be opened");
  return found;
}

function fromFolder(dir: string, depth = 0): Found {
  const found: Found = {};
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isFile() && e.name === POSTS) found.posts ??= fs.readFileSync(p, 'utf8');
    else if (e.isFile() && e.name === COLLECTIONS) found.collections ??= fs.readFileSync(p, 'utf8');
    else if (e.isDirectory() && depth < MAX_DEPTH) {
      const inner = fromFolder(p, depth + 1);
      found.posts ??= inner.posts;
      found.collections ??= inner.collections;
    }
  }
  return found;
}

/** An Instagram export: the downloaded .zip, its unzipped folder, or saved_posts.json itself. */
export async function readExport(p: string): Promise<{ posts: ParsedReel[]; collections: Map<string, string[]> }> {
  const stat = await fs.promises.stat(p);
  const found: Found = stat.isDirectory()
    ? fromFolder(p)
    : p.toLowerCase().endsWith('.zip')
      ? await fromZip(p)
      : { posts: await fs.promises.readFile(p, 'utf8') };
  if (found.posts === undefined) throw new ExportFormatError(`No ${POSTS} in this export`);

  let postsJson: unknown;
  try {
    postsJson = JSON.parse(found.posts);
  } catch {
    throw new ExportFormatError("This isn't an Instagram saved posts file");
  }
  let collections = new Map<string, string[]>();
  try {
    if (found.collections !== undefined) collections = parseSavedCollections(JSON.parse(found.collections));
  } catch {
    // Collections only add names to match on; posts import without them.
  }
  return { posts: parseSavedPosts(postsJson), collections };
}
