import { SYNCED_KEYS, type SyncOp } from '../sync-ops.ts';
import { IMAGE_FILE_RE } from '../page-images.ts';
import type { FileRules } from './file-rules.ts';
import { ALL_ENTITIES, AUDIO_FILE_RE, type DownloadRequest, type Entity, MAX_REQUEST_BYTES, POLISHED_FILE_RE, PUSH_MAX_MUTATIONS, type PullRequest, type PushRequest, type StorageResponse, type UploadRequest } from './protocol.ts';
import type { SyncCore } from './server-core.ts';

// The `sync` Edge Function's request handling, kept free of Deno so it is unit-tested in Node.
// The account always comes from the verified token; nothing in the body can choose it.

export type HandlerDeps = {
  /** The user id for a valid access token, else null. */
  verify(jwt: string): Promise<string | null>;
  core: Pick<SyncCore, 'push' | 'pull'>;
  /** Signed URLs for audio and images; without it the file routes are 404. */
  files?: Pick<FileRules, 'upload' | 'download' | 'afterPush'>;
  /** The account's storage against its plan; without it the `storage` route is 404. */
  storage?(userId: string): Promise<StorageResponse>;
  /** Tells the account's other PCs to sync now (a Realtime broadcast); `from` is the pushing PC. */
  notify?(userId: string, from: string): Promise<void>;
  /**
   * Removes every account's oversized files (`FileRules.sweepOversized`) for the scheduled job, whose
   * `x-sweep-key` it checks first; false: not the job's key. Without it the `sweep` route is 404.
   */
  sweep?(key: string): Promise<boolean>;
  /** Browser origins allowed to call (the web app); a request without an Origin is unaffected. */
  origins?: readonly string[];
};

const MAX_ID = 200;

type Headers = Record<string, string>;

const json = (status: number, body: unknown, extra: Headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...extra } });

/** CORS headers for an allowed browser origin, else none. */
function corsFor(req: Request, origins: readonly string[] | undefined): Headers {
  const origin = req.headers.get('origin');
  return origin && origins?.includes(origin) ? { 'access-control-allow-origin': origin, vary: 'Origin' } : {};
}

class BadRequest extends Error {}

export async function handle(req: Request, deps: HandlerDeps): Promise<Response> {
  const cors = corsFor(req, deps.origins);
  if (req.method === 'OPTIONS' && cors['access-control-allow-origin'])
    return new Response(null, {
      status: 204,
      headers: {
        ...cors,
        'access-control-allow-methods': 'POST, OPTIONS',
        'access-control-allow-headers': 'authorization, apikey, content-type',
        'access-control-max-age': '86400',
      },
    });
  const reply = (status: number, body: unknown) => json(status, body, cors);
  const parts = new URL(req.url).pathname.split('/');
  const last = parts[parts.length - 1];
  const route = parts[parts.length - 2] === 'files' ? `files/${last}` : last;
  const routes = [...(deps.files ? ['push', 'pull', 'files/upload', 'files/download'] : ['push', 'pull']), ...(deps.storage ? ['storage'] : [])];
  if (req.method === 'POST' && route === 'sweep' && deps.sweep) return sweep(req, deps.sweep);
  if (req.method !== 'POST' || !routes.includes(route)) return reply(404, { error: 'Not found' });

  const auth = req.headers.get('authorization') ?? '';
  const jwt = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  const userId = jwt ? await deps.verify(jwt).catch(() => null) : null;
  if (!userId) return reply(401, { error: 'Sign in again' });

  const text = await req.text();
  if (new TextEncoder().encode(text).length > MAX_REQUEST_BYTES) return reply(413, { error: 'Too large' });

  try {
    let body: unknown;
    try {
      // Postgres JSON can't hold U+0000 (pasted text sometimes has it): drop it rather than fail the batch.
      body = JSON.parse(text, (_k, v) => (typeof v === 'string' ? v.replace(/\u0000/g, '') : v));
    } catch {
      throw new BadRequest('Not JSON');
    }
    if (route === 'push') {
      const push = readPush(body);
      const res = await deps.core.push(userId, push);
      // Removing deleted notes' audio is best effort: the hourly sweep catches what this misses.
      await deps.files?.afterPush(userId, push).catch((err) => console.error('[sync] files', err));
      // A missed ping only means the other PCs sync on their timer.
      if (push.mutations.length) await deps.notify?.(userId, push.clientId).catch((err) => console.error('[sync] ping', err));
      return reply(200, res);
    }
    if (route === 'files/upload') return reply(200, await deps.files!.upload(userId, readUpload(body)));
    if (route === 'files/download') return reply(200, await deps.files!.download(userId, readDownload(body)));
    if (route === 'storage') return reply(200, await deps.storage!(userId));
    return reply(200, await deps.core.pull(userId, readPull(body)));
  } catch (err) {
    if (err instanceof BadRequest) return reply(400, { error: err.message });
    // A value Postgres can't store (SQLSTATE class 22): this batch will never succeed, so say so.
    if (typeof (err as { code?: unknown })?.code === 'string' && (err as { code: string }).code.startsWith('22'))
      return reply(400, { error: 'A change could not be stored' });
    console.error('[sync] failed', err); // the function's own log; the client only learns that it failed
    return reply(500, { error: 'Server error' });
  }
}

/** The scheduled job's call: no account, only its key. */
async function sweep(req: Request, run: (key: string) => Promise<boolean>): Promise<Response> {
  const key = req.headers.get('x-sweep-key') ?? '';
  try {
    return key && (await run(key)) ? json(200, { ok: true }) : json(401, { error: 'Not allowed' });
  } catch (err) {
    console.error('[sync] sweep', err);
    return json(500, { error: 'Server error' });
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown, max = MAX_ID): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
const count = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;

function need(ok: boolean, what: string): asserts ok {
  if (!ok) throw new BadRequest(`Invalid ${what}`);
}

function readPull(b: unknown): PullRequest {
  need(isObject(b) && str(b.clientId, 100) && count(b.cursor), 'pull');
  const kinds = b.entities;
  // Absent: an app from before fitness. Present: only kinds the server knows.
  need(kinds === undefined || (Array.isArray(kinds) && kinds.length <= ALL_ENTITIES.length && kinds.every((k) => (ALL_ENTITIES as readonly unknown[]).includes(k))), 'entities');
  return { clientId: b.clientId as string, cursor: b.cursor as number, ...(kinds === undefined ? {} : { entities: kinds as Entity[] }) };
}

const fileName = (kind: unknown, name: unknown) =>
  typeof name === 'string' && (kind === 'audio' ? AUDIO_FILE_RE.test(name) : kind === 'image' && IMAGE_FILE_RE.test(name));

// Polished audio is made by the asr function, so it can be downloaded but not uploaded.
function readDownload(b: unknown): DownloadRequest {
  need(isObject(b) && (fileName(b.kind, b.name) || (b.kind === 'audio' && typeof b.name === 'string' && POLISHED_FILE_RE.test(b.name))), 'file');
  return { kind: b.kind as DownloadRequest['kind'], name: b.name as string };
}

function readUpload(b: unknown): UploadRequest {
  need(isObject(b) && fileName(b.kind, b.name) && count(b.size), 'file');
  return { kind: b.kind as UploadRequest['kind'], name: b.name as string, size: b.size as number, full: b.full === true };
}

function readPush(b: unknown): PushRequest {
  need(isObject(b) && str(b.clientId, 100) && str(b.deviceName, 100) && Array.isArray(b.mutations), 'push');
  const mutations = b.mutations as unknown[];
  need(mutations.length <= PUSH_MAX_MUTATIONS, 'push: too many changes');
  return {
    clientId: b.clientId as string,
    deviceName: b.deviceName as string,
    mutations: mutations.map((m) => {
      need(isObject(m) && str(m.id, 100) && count(m.baseVersion), 'change');
      return { id: m.id as string, op: readOp(m.op), baseVersion: m.baseVersion as number };
    }),
  };
}

/** What each update may change: never ids, and a body only through setBody/append/appendLine/setTask (they carry the conflict rules). */
const UPDATABLE: Record<string, readonly string[]> = {
  'note.update': ['title', 'folderId', 'starred', 'show', 'transcript', 'transcriptLang', 'transcribedAt', 'polishedAt', 'updatedAt'],
  'page.update': ['title', 'folderId', 'starred', 'updatedAt'],
  'folder.update': ['name', 'parentId', 'updatedAt'],
  'meal.update': ['at', 'kind', 'text', 'status', 'tries', 'items', 'updatedAt'],
};

/** The fields a created row must have. */
const REQUIRED: Record<string, Record<string, 'string' | 'number' | 'boolean'>> = {
  'note.create': { title: 'string', createdAt: 'number', updatedAt: 'number' },
  'page.create': { title: 'string', body: 'string', createdAt: 'number', updatedAt: 'number' },
  'folder.create': { name: 'string', createdAt: 'number', updatedAt: 'number' },
  'meal.create': { at: 'number', kind: 'string', text: 'string', status: 'string', tries: 'number', updatedAt: 'number' },
  'water.create': { at: 'number', ml: 'number', updatedAt: 'number' },
  'weight.create': { at: 'number', kg: 'number', updatedAt: 'number' },
  'fitness.set': { sex: 'string', birthYear: 'number', heightCm: 'number', activity: 'number', goal: 'string', paceKgPerWeek: 'number', glassMl: 'number', updatedAt: 'number' },
};

const ROW_OPS = new Set([
  'note.create', 'note.update', 'note.delete',
  'page.create', 'page.update', 'page.setBody', 'page.append', 'page.appendLine', 'page.setTask', 'page.delete',
  'folder.create', 'folder.update', 'folder.delete',
  'meal.create', 'meal.update', 'meal.delete', 'water.create', 'water.delete', 'weight.create', 'weight.delete', 'fitness.set',
]);

function readOp(o: unknown): SyncOp {
  need(isObject(o) && typeof o.op === 'string', 'change');
  if (o.op === 'prefs.set') {
    need((SYNCED_KEYS as readonly unknown[]).includes(o.key) && 'value' in o, 'setting');
    return o as SyncOp;
  }
  need(ROW_OPS.has(o.op) && str(o.id), `change ${o.op}`);
  const at = o.at === undefined || count(o.at);
  switch (o.op) {
    case 'fitness.set':
    case 'note.create':
    case 'page.create':
    case 'folder.create':
    case 'meal.create':
    case 'water.create':
    case 'weight.create': {
      const row = o.row;
      // The profile is one row per account; its body carries no id.
      need(isObject(row) && (o.op === 'fitness.set' ? o.id === 'profile' : row.id === o.id), 'row');
      for (const [field, type] of Object.entries(REQUIRED[o.op])) need(typeof (row as Record<string, unknown>)[field] === type, `row.${field}`);
      break;
    }
    case 'note.update':
    case 'page.update':
    case 'folder.update':
    case 'meal.update': {
      const fields = o.fields;
      need(isObject(fields), 'fields');
      for (const k of Object.keys(fields as object)) need(UPDATABLE[o.op].includes(k), `field ${k}`);
      break;
    }
    case 'page.setBody':
      need(typeof o.body === 'string' && at, 'body');
      break;
    case 'page.append':
      need(typeof o.text === 'string' && typeof o.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.day) && at, 'append');
      break;
    case 'page.appendLine':
      need(typeof o.text === 'string' && o.text.trim() !== '' && at, 'append');
      break;
    case 'page.setTask':
      need(count(o.line) && typeof o.lineText === 'string' && typeof o.checked === 'boolean' && at, 'task');
      break;
  }
  return o as SyncOp;
}
