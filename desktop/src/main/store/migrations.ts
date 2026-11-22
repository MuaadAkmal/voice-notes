import type Database from 'better-sqlite3';

// Append-only. Index i upgrades user_version i → i+1. Never edit a shipped entry.
export const MIGRATIONS: string[] = [
  `CREATE TABLE notes (
     id          TEXT PRIMARY KEY,
     title       TEXT NOT NULL,
     file_path   TEXT NOT NULL,
     duration_ms INTEGER NOT NULL,
     size_bytes  INTEGER NOT NULL,
     mime_type   TEXT NOT NULL,
     status      TEXT NOT NULL CHECK (status IN ('ok', 'missing')),
     created_at  INTEGER NOT NULL,
     updated_at  INTEGER NOT NULL,
     synced_at   INTEGER
   );
   CREATE INDEX notes_created_at ON notes (created_at);`,
  `CREATE TABLE folders (
     id         TEXT PRIMARY KEY,
     name       TEXT NOT NULL,
     parent_id  TEXT REFERENCES folders(id),
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL
   );
   CREATE INDEX folders_parent ON folders (parent_id);
   ALTER TABLE notes ADD COLUMN folder_id TEXT REFERENCES folders(id);
   CREATE INDEX notes_folder ON notes (folder_id);`,
  `ALTER TABLE notes ADD COLUMN source TEXT NOT NULL DEFAULT 'mic' CHECK (source IN ('mic', 'system', 'both'));`,
  `ALTER TABLE notes ADD COLUMN kind TEXT NOT NULL DEFAULT 'note' CHECK (kind IN ('note', 'rewind'));
   ALTER TABLE notes ADD COLUMN window_title TEXT;
   ALTER TABLE notes ADD COLUMN show TEXT;
   ALTER TABLE notes ADD COLUMN starred INTEGER NOT NULL DEFAULT 0;
   CREATE INDEX notes_show ON notes (show);`,
  `CREATE TABLE pages (
     id         TEXT PRIMARY KEY,
     title      TEXT NOT NULL,
     body       TEXT NOT NULL DEFAULT '',
     folder_id  TEXT REFERENCES folders(id),
     starred    INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL,
     synced_at  INTEGER
   );
   CREATE INDEX pages_folder ON pages (folder_id);`,
  `ALTER TABLE notes ADD COLUMN transcript TEXT;
   ALTER TABLE notes ADD COLUMN transcript_lang TEXT;
   ALTER TABLE notes ADD COLUMN transcribed_at INTEGER;`,
  `CREATE TABLE dictations (
     id         TEXT PRIMARY KEY,
     text       TEXT NOT NULL,
     app        TEXT,
     created_at INTEGER NOT NULL
   );
   CREATE INDEX dictations_created_at ON dictations (created_at);`,
  // Sync prep: deletes become tombstones, rows remember the server version they were synced at,
  // and local changes queue in the outbox (see docs/superpowers/specs/2026-10-26-sync-prep-design.md).
  `ALTER TABLE notes   ADD COLUMN deleted_at INTEGER;
   ALTER TABLE notes   ADD COLUMN version INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE pages   ADD COLUMN deleted_at INTEGER;
   ALTER TABLE pages   ADD COLUMN version INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE folders ADD COLUMN deleted_at INTEGER;
   ALTER TABLE folders ADD COLUMN version INTEGER NOT NULL DEFAULT 0;
   CREATE TABLE outbox (
     seq          INTEGER PRIMARY KEY AUTOINCREMENT,
     mutation_id  TEXT NOT NULL UNIQUE,
     op           TEXT NOT NULL,
     entity_id    TEXT NOT NULL,
     payload      TEXT NOT NULL,
     base_version INTEGER NOT NULL,
     in_flight    INTEGER NOT NULL DEFAULT 0,
     sent         INTEGER NOT NULL DEFAULT 0,
     created_at   INTEGER NOT NULL
   );
   CREATE INDEX outbox_entity ON outbox (entity_id);
   CREATE TABLE sync_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);`,
  // Sync files: a note's audio can be in the account but not on this PC yet ('remote'), which needs
  // a table rebuild for the CHECK; files waiting to upload queue in file_outbox.
  `CREATE TABLE notes_new (
     id              TEXT PRIMARY KEY,
     title           TEXT NOT NULL,
     file_path       TEXT NOT NULL,
     duration_ms     INTEGER NOT NULL,
     size_bytes      INTEGER NOT NULL,
     mime_type       TEXT NOT NULL,
     status          TEXT NOT NULL CHECK (status IN ('ok', 'missing', 'remote')),
     created_at      INTEGER NOT NULL,
     updated_at      INTEGER NOT NULL,
     synced_at       INTEGER,
     folder_id       TEXT REFERENCES folders(id),
     source          TEXT NOT NULL DEFAULT 'mic' CHECK (source IN ('mic', 'system', 'both')),
     kind            TEXT NOT NULL DEFAULT 'note' CHECK (kind IN ('note', 'rewind')),
     window_title    TEXT,
     show            TEXT,
     starred         INTEGER NOT NULL DEFAULT 0,
     transcript      TEXT,
     transcript_lang TEXT,
     transcribed_at  INTEGER,
     deleted_at      INTEGER,
     version         INTEGER NOT NULL DEFAULT 0
   );
   INSERT INTO notes_new (id, title, file_path, duration_ms, size_bytes, mime_type, status, created_at, updated_at, synced_at,
     folder_id, source, kind, window_title, show, starred, transcript, transcript_lang, transcribed_at, deleted_at, version)
   SELECT id, title, file_path, duration_ms, size_bytes, mime_type, status, created_at, updated_at, synced_at,
     folder_id, source, kind, window_title, show, starred, transcript, transcript_lang, transcribed_at, deleted_at, version FROM notes;
   DROP TABLE notes;
   ALTER TABLE notes_new RENAME TO notes;
   CREATE INDEX notes_created_at ON notes (created_at);
   CREATE INDEX notes_folder ON notes (folder_id);
   CREATE INDEX notes_show ON notes (show);
   CREATE TABLE file_outbox (
     kind       TEXT NOT NULL CHECK (kind IN ('audio', 'image')),
     name       TEXT NOT NULL,
     attempts   INTEGER NOT NULL DEFAULT 0,
     next_at    INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL,
     PRIMARY KEY (kind, name)
   );`,
  // Finished pomodoro focus sessions, for the Pomodoro page (this PC only, never synced).
  `CREATE TABLE pomodoro_sessions (
     id           TEXT PRIMARY KEY,
     completed_at INTEGER NOT NULL,
     focus_ms     INTEGER NOT NULL
   );
   CREATE INDEX pomodoro_sessions_completed_at ON pomodoro_sessions (completed_at);`,
  // Voice reminders (this PC only, never synced). fired_at: the notification was shown for this due_at.
  `CREATE TABLE reminders (
     id              TEXT PRIMARY KEY,
     text            TEXT NOT NULL,
     due_at          INTEGER NOT NULL,
     created_at      INTEGER NOT NULL,
     status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'cancelled')),
     fired_at        INTEGER,
     google_event_id TEXT
   );
   CREATE INDEX reminders_due ON reminders (status, due_at);`,
  // Voice blocks: a note a page owns (`[🎙 …](note://id)` in its body) is hidden from the note lists.
  // A column, not a kind: kind has a CHECK an older app's pull would fail on; it ignores this field.
  // Pull everything once more: voice blocks this PC pulled before it knew page_id get their page.
  // Safe to repeat: pulled rows are upserted and unsent local changes are laid back on top.
  `ALTER TABLE notes ADD COLUMN page_id TEXT;
   UPDATE sync_state SET value = '0' WHERE key = 'cursor';`,
  // Polished audio: when this note's ElevenLabs reading was made (null = none). Its file sits beside the recording.
  `ALTER TABLE notes ADD COLUMN polished_at INTEGER;`,
  // Reels tab (this PC only, never synced): see docs/superpowers/specs/2026-11-20-reels-tab-design.md.
  `CREATE TABLE reel_categories (
     id         TEXT PRIMARY KEY,
     name       TEXT NOT NULL,
     keywords   TEXT NOT NULL DEFAULT '[]',
     position   INTEGER NOT NULL,
     builtin    INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL
   );
   INSERT INTO reel_categories (id, name, keywords, position, builtin, created_at) VALUES ('other', 'Other', '[]', 1000000, 1, 0);
   CREATE TABLE reels (
     id           TEXT PRIMARY KEY,
     shortcode    TEXT NOT NULL UNIQUE,
     url          TEXT NOT NULL,
     creator      TEXT NOT NULL DEFAULT '',
     creator_name TEXT NOT NULL DEFAULT '',
     caption      TEXT NOT NULL DEFAULT '',
     hashtags     TEXT NOT NULL DEFAULT '[]',
     collections  TEXT NOT NULL DEFAULT '[]',
     saved_at     INTEGER NOT NULL,
     imported_at  INTEGER NOT NULL,
     category_id  TEXT NOT NULL,
     sorted_by    TEXT NOT NULL DEFAULT 'auto' CHECK (sorted_by IN ('auto', 'manual')),
     moved_at     INTEGER,
     thumb        TEXT NOT NULL DEFAULT 'pending' CHECK (thumb IN ('pending', 'ready', 'failed', 'gone')),
     thumb_tries  INTEGER NOT NULL DEFAULT 0,
     media        TEXT NOT NULL DEFAULT 'unknown' CHECK (media IN ('video', 'image', 'unknown')),
     removed_at   INTEGER
   );
   CREATE INDEX reels_category ON reels (category_id);
   CREATE INDEX reels_thumb ON reels (thumb, saved_at);
   CREATE TABLE reel_creators (
     creator     TEXT PRIMARY KEY,
     category_id TEXT NOT NULL,
     updated_at  INTEGER NOT NULL
   );`,
  // Instagram accounts signed in on this PC, and which of them saved each reel: see
  // docs/superpowers/specs/2026-11-22-reels-instagram-accounts-design.md.
  `CREATE TABLE reel_accounts (
     id          TEXT PRIMARY KEY,
     ig_user_id  TEXT NOT NULL UNIQUE,
     username    TEXT NOT NULL,
     partition   TEXT NOT NULL,
     added_at    INTEGER NOT NULL,
     fetched_at  INTEGER
   );
   CREATE TABLE reel_saves (
     reel_id    TEXT NOT NULL,
     account_id TEXT NOT NULL,
     PRIMARY KEY (reel_id, account_id)
   );
   CREATE INDEX reel_saves_account ON reel_saves (account_id);`,
  // Instagram collection names already turned into categories (lowercase), so one the user deleted isn't made again.
  `CREATE TABLE reel_collections_seen (name TEXT PRIMARY KEY);`,
  // A reel's transcript, made on demand (NULL = never, '' = no speech). Thumbnails the embed page couldn't give get
  // one more round, now that a signed-in account can be asked for them.
  `ALTER TABLE reels ADD COLUMN transcript TEXT;
   ALTER TABLE reels ADD COLUMN transcribed_at INTEGER;
   UPDATE reels SET thumb = 'pending', thumb_tries = 0 WHERE thumb IN ('failed', 'gone') AND removed_at IS NULL;`,
  // When a reel was first watched in the player (NULL = not yet): the tiles' dot and the Not watched filter.
  `ALTER TABLE reels ADD COLUMN watched_at INTEGER;`,
  // The Fitness tab, synced (rows meal, water, weight, fitness): see docs/superpowers/specs/2026-11-22-fitness-tab-design.md.
  // No CHECKs on kind or status: a value a newer app sends must still be stored here.
  `CREATE TABLE fitness_meals (
     id         TEXT PRIMARY KEY,
     at         INTEGER NOT NULL,
     kind       TEXT NOT NULL,
     text       TEXT NOT NULL,
     status     TEXT NOT NULL,
     tries      INTEGER NOT NULL DEFAULT 0,
     items      TEXT NOT NULL DEFAULT '[]',
     updated_at INTEGER NOT NULL,
     version    INTEGER NOT NULL DEFAULT 0,
     deleted_at INTEGER,
     mine       INTEGER NOT NULL DEFAULT 0 -- typed on this PC (never synced): only this PC estimates it
   );
   CREATE INDEX fitness_meals_at ON fitness_meals (at);
   CREATE TABLE fitness_water (
     id TEXT PRIMARY KEY, at INTEGER NOT NULL, ml INTEGER NOT NULL, updated_at INTEGER NOT NULL,
     version INTEGER NOT NULL DEFAULT 0, deleted_at INTEGER
   );
   CREATE INDEX fitness_water_at ON fitness_water (at);
   CREATE TABLE fitness_weights (
     id TEXT PRIMARY KEY, at INTEGER NOT NULL, kg REAL NOT NULL, updated_at INTEGER NOT NULL,
     version INTEGER NOT NULL DEFAULT 0, deleted_at INTEGER
   );
   CREATE TABLE fitness_profile (
     id TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at INTEGER NOT NULL,
     version INTEGER NOT NULL DEFAULT 0, deleted_at INTEGER
   );`,
];

export function migrate(db: Database.Database): void {
  const current = db.pragma('user_version', { simple: true }) as number;
  MIGRATIONS.slice(current).forEach((sql, i) => {
    db.transaction(() => {
      db.exec(sql);
      db.pragma(`user_version = ${current + i + 1}`);
    })();
  });
}
