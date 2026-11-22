import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { MIGRATIONS } from '../../src/main/store/migrations';
import { NoteStore } from '../../src/main/store/note-store';

let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'vn-m15-'));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

it('migration 15 adds Instagram accounts; reels already here belong to none', () => {
  const file = path.join(root, 'voice-notes.sqlite');
  const db = new Database(file);
  MIGRATIONS.slice(0, 14).forEach((sql) => db.exec(sql));
  db.pragma('user_version = 14');
  db.prepare(
    `INSERT INTO reels (id, shortcode, url, saved_at, imported_at, category_id) VALUES ('r1', 'ABC12', 'https://www.instagram.com/reel/ABC12/', 1, 1, 'other')`,
  ).run();
  db.close();

  const store = NoteStore.open(root);
  try {
    expect(store.reels.accounts()).toEqual([]);
    expect(store.reels.list()[0].accounts).toEqual([]);
  } finally {
    store.close();
  }
});
