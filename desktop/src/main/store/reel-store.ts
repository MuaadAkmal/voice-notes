import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { ImportSummary, Reel, ReelAccount, ReelCategory } from '../../shared/channels';
import { chooseCategory } from '../../shared/reels/auto-sort';
import type { ParsedReel } from '../../shared/reels/instagram';

export const OTHER_ID = 'other';
const MAX_THUMB_TRIES = 3;

type CategoryRow = { id: string; name: string; keywords: string; position: number; builtin: number; count: number };
type ReelRow = {
  id: string;
  shortcode: string;
  url: string;
  creator: string;
  creator_name: string;
  caption: string;
  hashtags: string;
  collections: string;
  saved_at: number;
  category_id: string;
  sorted_by: Reel['sortedBy'];
  thumb: Reel['thumb'];
  media: Reel['media'];
  accounts: string | null;
  transcript: string | null;
  watched_at: number | null;
};
type AccountRow = { id: string; username: string; fetched_at: number | null };
// The accounts that saved a reel, in the order they were added (GROUP_CONCAT alone keeps no order).
const ACCOUNTS_OF = `(SELECT GROUP_CONCAT(account_id) FROM (
   SELECT s.account_id FROM reel_saves s LEFT JOIN reel_accounts a ON a.id = s.account_id
   WHERE s.reel_id = r.id ORDER BY a.added_at, a.rowid))`;

const toCategory = (r: CategoryRow): ReelCategory => ({
  id: r.id,
  name: r.name,
  keywords: JSON.parse(r.keywords) as string[],
  position: r.position,
  builtin: r.builtin === 1,
  count: r.count,
});

const toReel = (r: ReelRow): Reel => ({
  id: r.id,
  shortcode: r.shortcode,
  url: r.url,
  creator: r.creator,
  creatorName: r.creator_name,
  caption: r.caption,
  hashtags: JSON.parse(r.hashtags) as string[],
  collections: JSON.parse(r.collections) as string[],
  savedAt: r.saved_at,
  categoryId: r.category_id,
  sortedBy: r.sorted_by,
  thumb: r.thumb,
  media: r.media,
  accounts: r.accounts ? r.accounts.split(',') : [],
  transcript: r.transcript,
  watchedAt: r.watched_at,
});

const toAccount = (r: AccountRow): ReelAccount => ({ id: r.id, username: r.username, fetchedAt: r.fetched_at });

/** Saved Instagram reels and the categories they're sorted into. Shares NoteStore's connection; this PC only, never synced. */
export class ReelStore {
  readonly thumbsDir: string;

  constructor(
    private readonly sqlite: Database.Database,
    private readonly now: () => number,
    rootDir: string,
  ) {
    this.thumbsDir = path.join(rootDir, 'reel-thumbs');
  }

  categories(): ReelCategory[] {
    const rows = this.sqlite
      .prepare(
        `SELECT c.id, c.name, c.keywords, c.position, c.builtin,
                (SELECT COUNT(*) FROM reels r WHERE r.category_id = c.id AND r.removed_at IS NULL) AS count
         FROM reel_categories c ORDER BY c.builtin, c.position`,
      )
      .all() as CategoryRow[];
    return rows.map(toCategory);
  }

  addCategory(name: string, keywords: string[]): ReelCategory {
    const clean = this.checkName(name, null);
    const last = this.sqlite.prepare('SELECT MAX(position) AS p FROM reel_categories WHERE builtin = 0').get() as { p: number | null };
    const row = { id: randomUUID(), name: clean, keywords: JSON.stringify(keywords), position: (last.p ?? -1) + 1 };
    this.sqlite
      .prepare('INSERT INTO reel_categories (id, name, keywords, position, builtin, created_at) VALUES (?, ?, ?, ?, 0, ?)')
      .run(row.id, row.name, row.keywords, row.position, this.now());
    return { ...row, keywords, builtin: false, count: 0 };
  }

  updateCategory(id: string, patch: { name?: string; keywords?: string[] }): void {
    this.mustBeEditable(id);
    if (patch.name !== undefined)
      this.sqlite.prepare('UPDATE reel_categories SET name = ? WHERE id = ?').run(this.checkName(patch.name, id), id);
    if (patch.keywords !== undefined)
      this.sqlite.prepare('UPDATE reel_categories SET keywords = ? WHERE id = ?').run(JSON.stringify(patch.keywords), id);
  }

  /** Its reels go to Other as auto (the hand choice pointed at a category that no longer exists), and so does its creator memory. */
  deleteCategory(id: string): void {
    this.mustBeEditable(id);
    this.sqlite.transaction(() => {
      this.sqlite.prepare("UPDATE reels SET category_id = ?, sorted_by = 'auto' WHERE category_id = ?").run(OTHER_ID, id);
      this.sqlite.prepare('DELETE FROM reel_creators WHERE category_id = ?').run(id);
      this.sqlite.prepare('DELETE FROM reel_categories WHERE id = ?').run(id);
    })();
  }

  /** Other keeps its place at the end whatever order comes in. */
  reorderCategories(ids: string[]): void {
    const set = this.sqlite.prepare('UPDATE reel_categories SET position = ? WHERE id = ? AND builtin = 0');
    this.sqlite.transaction(() => ids.filter((id) => id !== OTHER_ID).forEach((id, i) => set.run(i, id)))();
  }

  /** Every reel not removed, newest saved first. */
  list(): Reel[] {
    const rows = this.sqlite
      .prepare(
        `SELECT r.*, ${ACCOUNTS_OF} AS accounts
         FROM reels r WHERE r.removed_at IS NULL ORDER BY r.saved_at DESC, r.shortcode`,
      )
      .all() as ReelRow[];
    return rows.map(toReel);
  }

  /** One reel not removed, or undefined. */
  get(id: string): Reel | undefined {
    const row = this.sqlite
      .prepare(
        `SELECT r.*, ${ACCOUNTS_OF} AS accounts
         FROM reels r WHERE r.id = ? AND r.removed_at IS NULL`,
      )
      .get(id) as ReelRow | undefined;
    return row && toReel(row);
  }

  /** What's said in it ('' = no speech). */
  setTranscript(id: string, text: string): void {
    this.sqlite.prepare('UPDATE reels SET transcript = ?, transcribed_at = ? WHERE id = ?').run(text, this.now(), id);
  }

  /** Watched (keeps the first time; a reel watched again doesn't change it) or back to not watched. */
  setWatched(ids: string[], watched: boolean): void {
    const set = this.sqlite.prepare('UPDATE reels SET watched_at = CASE WHEN ? THEN COALESCE(watched_at, ?) END WHERE id = ?');
    const ts = this.now();
    this.sqlite.transaction(() => ids.forEach((id) => set.run(watched ? 1 : 0, ts, id)))();
  }

  /** Signed-in Instagram accounts, in the order they were added. */
  accounts(): ReelAccount[] {
    const rows = this.sqlite.prepare('SELECT id, username, fetched_at FROM reel_accounts ORDER BY added_at, rowid').all() as AccountRow[];
    return rows.map(toAccount);
  }

  /**
   * A signed-in account. The same Instagram user signing in again keeps its entry (and its saves) and takes the new
   * session; the old session's partition comes back so its storage can be cleared.
   */
  addAccount(igUserId: string, username: string, partition: string): { account: ReelAccount; replacedPartition: string | null } {
    const known = this.sqlite.prepare('SELECT id, partition FROM reel_accounts WHERE ig_user_id = ?').get(igUserId) as
      | { id: string; partition: string }
      | undefined;
    if (known) {
      this.sqlite.prepare('UPDATE reel_accounts SET username = ?, partition = ? WHERE id = ?').run(username, partition, known.id);
      const row = this.sqlite.prepare('SELECT id, username, fetched_at FROM reel_accounts WHERE id = ?').get(known.id) as AccountRow;
      return { account: toAccount(row), replacedPartition: known.partition === partition ? null : known.partition };
    }
    const id = randomUUID();
    this.sqlite
      .prepare('INSERT INTO reel_accounts (id, ig_user_id, username, partition, added_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, igUserId, username, partition, this.now());
    return { account: { id, username, fetchedAt: null }, replacedPartition: null };
  }

  partitionOf(id: string): string | undefined {
    return (this.sqlite.prepare('SELECT partition FROM reel_accounts WHERE id = ?').get(id) as { partition: string } | undefined)?.partition;
  }

  /** Forgets the account and what it saved; the reels stay. Returns its partition, to clear. */
  removeAccount(id: string): string | undefined {
    const partition = this.partitionOf(id);
    if (partition === undefined) return undefined;
    this.sqlite.transaction(() => {
      this.sqlite.prepare('DELETE FROM reel_saves WHERE account_id = ?').run(id);
      this.sqlite.prepare('DELETE FROM reel_accounts WHERE id = ?').run(id);
    })();
    return partition;
  }

  setUsername(id: string, username: string): void {
    this.sqlite.prepare('UPDATE reel_accounts SET username = ? WHERE id = ?').run(username, id);
  }

  markFetched(id: string): void {
    this.sqlite.prepare('UPDATE reel_accounts SET fetched_at = ? WHERE id = ?').run(this.now(), id);
  }

  /** This account saved these reels (shortcodes not in the library are passed over). */
  addSaves(accountId: string, shortcodes: string[]): void {
    const add = this.sqlite.prepare(
      'INSERT OR IGNORE INTO reel_saves (reel_id, account_id) SELECT id, ? FROM reels WHERE shortcode = ?',
    );
    this.sqlite.transaction(() => shortcodes.forEach((c) => add.run(accountId, c)))();
  }

  /** This account no longer has this reel saved. */
  removeSave(accountId: string, shortcode: string): void {
    this.sqlite
      .prepare('DELETE FROM reel_saves WHERE account_id = ? AND reel_id = (SELECT id FROM reels WHERE shortcode = ?)')
      .run(accountId, shortcode);
  }

  /** The accounts that saved this reel. */
  saversOf(shortcode: string): string[] {
    const rows = this.sqlite
      .prepare('SELECT s.account_id AS id FROM reel_saves s JOIN reels r ON r.id = s.reel_id WHERE r.shortcode = ?')
      .all(shortcode) as { id: string }[];
    return rows.map((r) => r.id);
  }

  /** Whether this account has already saved every one of these (none given: no). */
  allSavedBy(accountId: string, shortcodes: string[]): boolean {
    if (shortcodes.length === 0) return false;
    const has = this.sqlite.prepare(
      'SELECT 1 FROM reel_saves s JOIN reels r ON r.id = s.reel_id WHERE s.account_id = ? AND r.shortcode = ?',
    );
    return shortcodes.every((c) => has.get(accountId, c) !== undefined);
  }

  /**
   * The user's Instagram collections as categories: each name gets a category (an existing one with that name,
   * ignoring case, is used; one made before and deleted since isn't made again), and auto-sorted reels move to their
   * first collection's category. Hand moves stay. This is the user's own sorting, so it isn't plan-gated.
   */
  applyCollections(collections: Map<string, string[]>): { created: string[]; moved: number } {
    const created: string[] = [];
    let moved = 0;
    const idByName = new Map<string, string>();
    const seen = this.sqlite.prepare('SELECT 1 FROM reel_collections_seen WHERE name = ?');
    const markSeen = this.sqlite.prepare('INSERT OR IGNORE INTO reel_collections_seen (name) VALUES (?)');
    const byName = this.sqlite.prepare('SELECT id FROM reel_categories WHERE lower(name) = lower(?)');
    const moveTo = this.sqlite.prepare(
      "UPDATE reels SET category_id = ? WHERE shortcode = ? AND sorted_by = 'auto' AND removed_at IS NULL AND category_id != ?",
    );
    this.sqlite.transaction(() => {
      for (const raw of new Set([...collections.values()].flat())) {
        const name = raw.trim().slice(0, 40).trim();
        if (!name) continue;
        const key = name.toLowerCase();
        const existing = byName.get(name) as { id: string } | undefined;
        if (existing) idByName.set(raw, existing.id);
        else if (!seen.get(key)) {
          idByName.set(raw, this.addCategory(name, []).id);
          created.push(name);
        }
        markSeen.run(key);
      }
      this.addCollections(collections);
      for (const [code, names] of collections) {
        const target = names.map((n) => idByName.get(n)).find((id) => id !== undefined);
        if (target) moved += moveTo.run(target, code, target).changes;
      }
    })();
    return { created, moved };
  }

  /** Whether every one of these reels is already recorded in this collection (none given: no). */
  allInCollection(name: string, shortcodes: string[]): boolean {
    if (shortcodes.length === 0) return false;
    const get = this.sqlite.prepare('SELECT collections FROM reels WHERE shortcode = ?');
    return shortcodes.every((c) => {
      const row = get.get(c) as { collections: string } | undefined;
      return !!row && (JSON.parse(row.collections) as string[]).includes(name);
    });
  }

  /** Adds Instagram collection names to reels already here. */
  addCollections(collections: Map<string, string[]>): void {
    const find = this.sqlite.prepare('SELECT id, collections FROM reels WHERE shortcode = ?');
    const set = this.sqlite.prepare('UPDATE reels SET collections = ? WHERE id = ?');
    this.sqlite.transaction(() => {
      for (const [code, names] of collections) {
        const row = find.get(code) as { id: string; collections: string } | undefined;
        if (!row) continue;
        set.run(JSON.stringify([...new Set([...(JSON.parse(row.collections) as string[]), ...names])]), row.id);
      }
    })();
  }

  /**
   * Adds reels new to this PC (auto-sorted when `autoSort`, else to Other). Known ones, removed ones included,
   * only gain new collection names and an earlier saved date; their category never changes.
   */
  import(posts: ParsedReel[], collections: Map<string, string[]>, autoSort: boolean): ImportSummary {
    const summary: ImportSummary = { added: 0, sorted: 0, toOther: 0, alreadyHere: 0 };
    const categories = this.categories();
    const memory = this.creatorMemory();
    const find = this.sqlite.prepare('SELECT id, collections, saved_at FROM reels WHERE shortcode = ?');
    // A known reel whose thumbnail failed gets three fresh tries.
    const merge = this.sqlite.prepare(
      `UPDATE reels SET collections = ?, saved_at = ?,
         thumb = CASE WHEN thumb = 'failed' THEN 'pending' ELSE thumb END,
         thumb_tries = CASE WHEN thumb = 'failed' THEN 0 ELSE thumb_tries END
       WHERE id = ?`,
    );
    const insert = this.sqlite.prepare(
      `INSERT INTO reels (id, shortcode, url, creator, creator_name, caption, hashtags, collections, saved_at, imported_at, category_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const ts = this.now();
    this.sqlite.transaction(() => {
      for (const p of posts) {
        const names = collections.get(p.shortcode) ?? [];
        const known = find.get(p.shortcode) as { id: string; collections: string; saved_at: number } | undefined;
        if (known) {
          summary.alreadyHere++;
          const merged = [...new Set([...(JSON.parse(known.collections) as string[]), ...names])];
          merge.run(JSON.stringify(merged), Math.min(known.saved_at, p.savedAt), known.id);
          continue;
        }
        const pick = autoSort
          ? chooseCategory({ ...p, collections: names }, categories, memory)
          : { categoryId: OTHER_ID, matched: false };
        if (pick.matched) summary.sorted++;
        else summary.toOther++;
        summary.added++;
        insert.run(
          randomUUID(), p.shortcode, p.url, p.creator, p.creatorName, p.caption,
          JSON.stringify(p.hashtags), JSON.stringify(names), p.savedAt, ts, pick.categoryId,
        );
      }
    })();
    return summary;
  }

  /** A move by hand: never changed by auto-sort again, and the creator's next reels follow it. */
  move(ids: string[], categoryId: string): void {
    if (!this.sqlite.prepare('SELECT 1 FROM reel_categories WHERE id = ?').get(categoryId)) throw new Error('No such category');
    const ts = this.now();
    const update = this.sqlite.prepare("UPDATE reels SET category_id = ?, sorted_by = 'manual', moved_at = ? WHERE id = ?");
    const creatorOf = this.sqlite.prepare('SELECT creator FROM reels WHERE id = ?');
    const remember = this.sqlite.prepare(
      `INSERT INTO reel_creators (creator, category_id, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (creator) DO UPDATE SET category_id = excluded.category_id, updated_at = excluded.updated_at`,
    );
    const forget = this.sqlite.prepare('DELETE FROM reel_creators WHERE creator = ?');
    this.sqlite.transaction(() => {
      for (const id of ids) {
        update.run(categoryId, ts, id);
        const row = creatorOf.get(id) as { creator: string } | undefined;
        if (!row?.creator) continue;
        if (categoryId === OTHER_ID) forget.run(row.creator);
        else remember.run(row.creator, categoryId, ts);
      }
    })();
  }

  /** Hidden for good (a re-import skips it); its thumbnail goes at once. */
  remove(ids: string[]): void {
    const ts = this.now();
    const get = this.sqlite.prepare('SELECT shortcode FROM reels WHERE id = ?');
    const hide = this.sqlite.prepare('UPDATE reels SET removed_at = ? WHERE id = ?');
    for (const id of ids) {
      const row = get.get(id) as { shortcode: string } | undefined;
      if (!row) continue;
      hide.run(ts, id);
      fs.rmSync(this.thumbPath(row.shortcode), { force: true });
    }
  }

  /** Re-runs auto-sort on the auto reels in Other; returns how many moved. */
  sortOther(): number {
    const categories = this.categories();
    const memory = this.creatorMemory();
    const rows = this.sqlite
      .prepare("SELECT * FROM reels WHERE category_id = ? AND sorted_by = 'auto' AND removed_at IS NULL")
      .all(OTHER_ID) as ReelRow[];
    const set = this.sqlite.prepare('UPDATE reels SET category_id = ? WHERE id = ?');
    let moved = 0;
    this.sqlite.transaction(() => {
      for (const r of rows.map(toReel)) {
        const pick = chooseCategory(r, categories, memory);
        if (!pick.matched) continue;
        set.run(pick.categoryId, r.id);
        moved++;
      }
    })();
    return moved;
  }

  nextPendingThumb(): { id: string; shortcode: string } | undefined {
    return this.sqlite
      .prepare("SELECT id, shortcode FROM reels WHERE thumb = 'pending' AND removed_at IS NULL ORDER BY saved_at, shortcode LIMIT 1")
      .get() as { id: string; shortcode: string } | undefined;
  }

  setThumb(id: string, result: { thumb: 'ready' | 'gone' | 'failed'; media?: Reel['media'] } | { retry: true }): void {
    if ('retry' in result) {
      this.sqlite
        .prepare(
          `UPDATE reels SET thumb_tries = thumb_tries + 1,
             thumb = CASE WHEN thumb_tries + 1 >= ? THEN 'failed' ELSE thumb END WHERE id = ?`,
        )
        .run(MAX_THUMB_TRIES, id);
      return;
    }
    this.sqlite.prepare('UPDATE reels SET thumb = ?, media = COALESCE(?, media) WHERE id = ?').run(result.thumb, result.media ?? null, id);
  }

  thumbPath(shortcode: string): string {
    return path.join(this.thumbsDir, `${shortcode}.jpg`);
  }

  private creatorMemory(): Map<string, string> {
    const rows = this.sqlite.prepare('SELECT creator, category_id FROM reel_creators').all() as { creator: string; category_id: string }[];
    return new Map(rows.map((r) => [r.creator, r.category_id]));
  }

  private mustBeEditable(id: string): void {
    const row = this.sqlite.prepare('SELECT builtin FROM reel_categories WHERE id = ?').get(id) as { builtin: number } | undefined;
    if (!row) throw new Error('No such category');
    if (row.builtin) throw new Error("Other can't be renamed or deleted");
  }

  /** Trimmed, 1–40 chars, and no other category (Other included) already has it, ignoring case. */
  private checkName(name: string, selfId: string | null): string {
    const clean = name.trim();
    if (!clean) throw new Error('A category needs a name');
    const clash = this.sqlite
      .prepare('SELECT 1 FROM reel_categories WHERE lower(name) = lower(?) AND id IS NOT ?')
      .get(clean, selfId);
    if (clash) throw new Error(`There's already a category called ${clean}`);
    return clean;
  }
}
