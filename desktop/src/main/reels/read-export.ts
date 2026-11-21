import fs from 'node:fs';
import path from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { ExportFormatError, parseSavedCollections, parseSavedPosts, type ParsedReel } from '../../shared/reels/export';

const POSTS = 'saved_posts.json';
const COLLECTIONS = 'saved_collections.json';
const MAX_DEPTH = 6;

type Found = { posts?: string; collections?: string };

/** Only the two saved files are unpacked; a full export zip also holds photos and messages. */
function fromZip(file: string): Found {
  const wanted = (name: string) => [POSTS, COLLECTIONS].includes(path.posix.basename(name));
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(fs.readFileSync(file), { filter: (f) => wanted(f.name) });
  } catch {
    throw new ExportFormatError("This zip couldn't be opened");
  }
  const found: Found = {};
  for (const [name, bytes] of Object.entries(entries)) {
    const key = path.posix.basename(name) === POSTS ? 'posts' : 'collections';
    found[key] ??= strFromU8(bytes);
  }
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
      ? fromZip(p)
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
