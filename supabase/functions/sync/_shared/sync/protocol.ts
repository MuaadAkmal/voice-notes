import type { FitnessProfile, MealRow, WaterRow, WeightRow } from '../fitness/food.ts';
import type { FolderRow, NoteRow, PageRow, SyncedKey, SyncOp } from '../sync-ops.ts';

// The wire contract between a PC and the sync server (the app, the Edge Function and the tests).

export type PushRequest = {
  clientId: string;
  deviceName: string;
  mutations: { id: string; op: SyncOp; baseVersion: number }[];
};
export type PushResponse = { acked: { id: string; version: number }[] };

/** What every app knows; a pull that doesn't name its kinds gets only these (apps from before fitness). */
export const LEGACY_ENTITIES = ['note', 'page', 'folder'] as const;
export const ALL_ENTITIES = [...LEGACY_ENTITIES, 'meal', 'water', 'weight', 'fitness'] as const;
export type Entity = (typeof ALL_ENTITIES)[number];

/** `entities`: the row kinds this app can store (absent: LEGACY_ENTITIES). */
export type PullRequest = { clientId: string; cursor: number; entities?: Entity[] };

export type ServerRow =
  | { entity: 'note'; id: string; version: number; deleted: boolean; data: NoteRow | null }
  | { entity: 'page'; id: string; version: number; deleted: boolean; data: PageRow | null }
  | { entity: 'folder'; id: string; version: number; deleted: boolean; data: FolderRow | null }
  | { entity: 'meal'; id: string; version: number; deleted: boolean; data: MealRow | null }
  | { entity: 'water'; id: string; version: number; deleted: boolean; data: WaterRow | null }
  | { entity: 'weight'; id: string; version: number; deleted: boolean; data: WeightRow | null }
  | { entity: 'fitness'; id: string; version: number; deleted: boolean; data: FitnessProfile | null };

export type PullPref = { key: SyncedKey; value: unknown; version: number };

export type PullResponse = {
  cursor: number;
  hasMore: boolean;
  rows: ServerRow[];
  prefs: PullPref[];
  /** The row kinds this server stores; absent from a server from before fitness (an app holds fitness changes back). */
  kinds?: Entity[];
};

export type SyncServer = {
  push(req: PushRequest): Promise<PushResponse>;
  pull(req: PullRequest): Promise<PullResponse>;
};

// Files (audio, page images): the function hands out short-lived signed URLs; bytes go straight to Storage.
export type FileKind = 'audio' | 'image';
/** `full`: this app understands `storage-full`. Older apps drop a file on any status they don't know, so they're told `not-yet` instead. */
export type UploadRequest = { kind: FileKind; name: string; size: number; full?: boolean };
/** `storage-full`: the account's plan has no room for this file; try again later. */
export type UploadResponse = { status: 'ok'; url: string } | { status: 'not-yet' | 'gone' | 'too-large' | 'storage-full' };
/** The account's synced audio and images against its plan's cap, in bytes (`storage` route). */
export type StorageResponse = { used: number; limit: number };
export type DownloadRequest = { kind: FileKind; name: string };
export type DownloadResponse = { status: 'ok'; url: string } | { status: 'not-uploaded' };
export const FILE_LIMITS: Record<FileKind, number> = { audio: 50 * 1024 * 1024, image: 20 * 1024 * 1024 };
export const AUDIO_FILE_RE = /^[0-9a-f-]{36}\.webm$/;
/** The polished (read-aloud) audio of a note: downloaded like audio, but made by the asr function, never uploaded. */
export const POLISHED_FILE_RE = /^[0-9a-f-]{36}\.polished\.mp3$/;

export const PUSH_MAX_MUTATIONS = 100;
/** The largest request body the server reads (UTF-8 bytes); a bigger one is refused with 413. */
export const MAX_REQUEST_BYTES = 1024 * 1024;
export const PULL_PAGE_SIZE = 500;
