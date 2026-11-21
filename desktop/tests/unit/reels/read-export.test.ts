import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { beforeEach, expect, it } from 'vitest';
import { readExport } from '../../../src/main/reels/read-export';
import { ExportFormatError } from '../../../src/shared/reels/export';
import { item } from './fixtures';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vn-reel-export-'));
});

const posts = JSON.stringify([item({ code: 'AAA', caption: 'gym' }), item({ code: 'BBB' })]);
const collections = JSON.stringify({
  saved_saved_collections: [
    { string_map_data: { Name: { value: 'Gym' } } },
    { string_map_data: { Name: { value: 'x', href: 'https://www.instagram.com/reel/AAA/' } } },
  ],
});
const zip = (files: Record<string, string>) => {
  const p = path.join(dir, 'instagram-export.zip');
  fs.writeFileSync(p, zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)]))));
  return p;
};

it('reads both files from a zip, wherever they sit', async () => {
  const p = zip({
    'your_instagram_activity/saved/saved_posts.json': posts,
    'your_instagram_activity/saved/saved_collections.json': collections,
    'your_instagram_activity/likes/liked_posts.json': '[]',
  });
  const out = await readExport(p);
  expect(out.posts.map((r) => r.shortcode)).toEqual(['AAA', 'BBB']);
  expect(out.collections).toEqual(new Map([['AAA', ['Gym']]]));
});

it('reads a folder with only saved_posts.json', async () => {
  fs.mkdirSync(path.join(dir, 'export', 'your_instagram_activity', 'saved'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'export', 'your_instagram_activity', 'saved', 'saved_posts.json'), posts);
  const out = await readExport(path.join(dir, 'export'));
  expect(out.posts).toHaveLength(2);
  expect(out.collections.size).toBe(0);
});

it('reads a bare saved_posts.json', async () => {
  const p = path.join(dir, 'saved_posts.json');
  fs.writeFileSync(p, posts);
  expect((await readExport(p)).posts).toHaveLength(2);
});

it('says so when a zip has no saved posts', async () => {
  const p = zip({ 'your_instagram_activity/likes/liked_posts.json': '[]' });
  await expect(readExport(p)).rejects.toThrow(new ExportFormatError('No saved_posts.json in this export'));
});

it('rejects a JSON file that is not an export', async () => {
  const p = path.join(dir, 'notes.json');
  fs.writeFileSync(p, '{"hello": 1}');
  await expect(readExport(p)).rejects.toBeInstanceOf(ExportFormatError);
});

it('rejects a file that is not JSON or a zip', async () => {
  const p = path.join(dir, 'photo.json');
  fs.writeFileSync(p, 'not json');
  await expect(readExport(p)).rejects.toBeInstanceOf(ExportFormatError);
});

it('a broken saved_collections.json still imports the posts', async () => {
  const p = zip({ 'saved/saved_posts.json': posts, 'saved/saved_collections.json': '{broken' });
  const out = await readExport(p);
  expect(out.posts).toHaveLength(2);
  expect(out.collections.size).toBe(0);
});
