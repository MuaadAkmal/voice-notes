import fs from 'node:fs';
import log from 'electron-log/main';
import type { Note, StatusMap, TestResult } from '../../shared/channels';
import { glossaryPrompt } from '../../shared/custom-words';
import { cleanTranscript, type TranscribeLanguage } from '../../shared/transcription';
import { silentWav, trimWav } from '../../shared/wav';
import type { NoteStore } from '../store/note-store';
import { type CloudAsrClient, type CloudUsage, QuotaExceeded } from './cloud-client';
import type { Endpoint } from './endpoint';
import { transcribe as realTranscribe } from './openai-client';
import { TranscriptionQueue } from './queue';
import type { Secrets } from './secrets';

export type ServiceDeps = {
  store: Pick<NoteStore, 'get' | 'absolutePath' | 'setTranscript'>;
  /** Where a job's request goes, read when the job starts. */
  endpoint: () => Promise<Endpoint>;
  secrets: Pick<Secrets, 'get'>; // for testing a server the user hasn't saved yet
  /** The dashboard decodes the clip and returns 16 kHz mono WAV (main has no audio decoder). */
  toWav: (bytes: Uint8Array, mimeType: string) => Promise<Uint8Array>;
  readFile?: (absPath: string) => Promise<Uint8Array>;
  /** Brings a remote note's audio (recorded on another PC) to this PC first. */
  fetchAudio?: (id: string) => Promise<void>;
  transcribe?: typeof realTranscribe;
  /** The `cloud` provider's client. */
  cloud?: Pick<CloudAsrClient, 'transcribe'>;
  /** The user's custom words, read per request. */
  words?: () => string[];
  now?: () => number;
  notesChanged: () => void;
  onStatus: (s: StatusMap) => void;
  /** The Cloud month so far, after each cloud transcript that says. */
  onUsage?: (u: CloudUsage) => void;
  /** The cloud refused a clip for minutes (resetsAt may be ''). */
  onQuotaExceeded?: (resetsAt: string) => void;
  /** A note's transcript was saved. */
  onTranscribed?: (id: string) => void;
  /** Cloud voice notes cleaned up before they are saved: `enabled` read per job; `polish` answers null to keep the text. */
  cleanup?: { enabled(): boolean; polish(text: string, signal: AbortSignal): Promise<string | null> };
};

/** Only set for the cloud, so requests to a server keep their exact shape. */
const cloudFlag = (ep: Endpoint) => (ep.cloud ? { cloud: true } : {});

type Request = Parameters<typeof realTranscribe>[0] & { cloud?: boolean; keyterms?: string[]; clean?: boolean };

const MISSING = 'Audio file is missing';
const LOCAL_MIN_TIMEOUT_MS = 10 * 60_000;
const CLEANUP_MIN_WORDS = 6; // as dictation: a few words have nothing to tidy
/** How long a note waits for its cleanup: jobs run one at a time, so a stalled call can't hold the rest. */
export const CLEANUP_TIMEOUT_MS = 30_000;

/** Voice note → WAV → the user's server → transcript on the note, one note at a time. */
export class TranscriptionService {
  private readonly queue: TranscriptionQueue;
  private readonly readFile: (absPath: string) => Promise<Uint8Array>;
  private readonly transcribe: (req: Request) => ReturnType<typeof realTranscribe>;
  private readonly now: () => number;

  constructor(private readonly d: ServiceDeps) {
    this.readFile = d.readFile ?? ((p) => fs.promises.readFile(p));
    this.transcribe = d.transcribe ?? realTranscribe;
    this.now = d.now ?? Date.now;
    const openai = this.transcribe;
    // Every request goes through here: the cloud client for `cloud`, else the OpenAI-shaped one.
    this.transcribe = (req) => {
      const { cloud, keyterms, clean = false, ...plain } = req;
      if (!cloud) return openai(plain);
      if (!d.cloud) return Promise.reject(new Error('Set up transcription first'));
      const call = keyterms || clean ? d.cloud.transcribe(req.audio, req.language, req.signal, clean, keyterms) : d.cloud.transcribe(req.audio, req.language);
      return call.then(
        (r) => {
          if ('usage' in r && r.usage) d.onUsage?.(r.usage);
          return r;
        },
        (e: unknown) => {
          if (e instanceof QuotaExceeded) d.onQuotaExceeded?.(e.resetsAt);
          throw e;
        },
      );
    };
    this.queue = new TranscriptionQueue(
      (id, language) => this.run(id, language),
      d.onStatus,
    );
  }

  enqueue(ids: string[], language: TranscribeLanguage): void {
    this.queue.enqueue(ids, language === 'auto' ? null : language);
  }

  status(): StatusMap {
    return this.queue.status();
  }

  idle(): Promise<void> {
    return this.queue.idle();
  }

  /** Only the first `seconds` of a note, outside the queue: nothing is stored. Throws when it can't. */
  async peek(id: string, seconds: number): Promise<string> {
    const note = this.d.store.get(id);
    if (!note || note.status !== 'ok') throw new Error(MISSING);
    const audio = trimWav(await this.d.toWav(await this.readAudio(note), note.mimeType), seconds);
    const ep = await this.d.endpoint();
    try {
      const { text } = await this.transcribe({ ...cloudFlag(ep), ...this.wordsFor(ep), baseUrl: ep.baseUrl, model: ep.model, apiKey: ep.apiKey, language: null, audio, filename: `${id}.wav` });
      return text;
    } finally {
      ep.release();
    }
  }

  /** Any clip (a reel's sound), outside the queue and word for word: its cleaned text. Throws when it can't. */
  async transcribeClip(audio: Uint8Array, filename: string, language: TranscribeLanguage): Promise<string> {
    const ep = await this.d.endpoint();
    try {
      const { text } = await this.transcribe({
        ...cloudFlag(ep),
        ...this.wordsFor(ep),
        baseUrl: ep.baseUrl,
        model: ep.model,
        apiKey: ep.apiKey,
        language: language === 'auto' ? null : language,
        audio,
        filename,
        ...(ep.local ? { timeoutMs: LOCAL_MIN_TIMEOUT_MS } : {}),
      });
      return cleanTranscript(text);
    } finally {
      ep.release();
    }
  }

  /** One second of silence through the same client: checks URL, key and model together. */
  test(baseUrl: string, model: string): Promise<TestResult> {
    return this.probe(async () => ({ baseUrl, model, apiKey: this.d.secrets.get('server'), local: false, cloud: false, release: () => undefined }));
  }

  /** The same check against the provider in use (for the built-in engine, includes loading the model). */
  testCurrent(): Promise<TestResult> {
    return this.probe(this.d.endpoint);
  }

  private async probe(endpoint: () => Promise<Endpoint>): Promise<TestResult> {
    const started = this.now();
    try {
      const ep = await endpoint();
      try {
        const { language } = await this.transcribe({
          ...cloudFlag(ep),
          baseUrl: ep.baseUrl,
          model: ep.model,
          apiKey: ep.apiKey,
          language: null,
          audio: silentWav(1),
          filename: 'test.wav',
        });
        return { ok: true, ms: this.now() - started, language };
      } finally {
        ep.release();
      }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  private async run(id: string, language: string | null): Promise<void> {
    let note = this.d.store.get(id);
    if (!note) return; // deleted while queued
    if (note.status === 'remote' && this.d.fetchAudio) {
      await this.d.fetchAudio(id);
      note = this.d.store.get(id);
      if (!note) return;
    }
    if (note.status !== 'ok') throw new Error(MISSING);
    const audio = await this.d.toWav(await this.readAudio(note), note.mimeType);
    // Resolved when the job starts, so a fix made on the setup page applies to queued notes too.
    const ep = await this.d.endpoint();
    // Cloud only: Scribe leaves out fillers (no_verbatim), then the text is tidied like a dictation.
    const clean = ep.cloud && (this.d.cleanup?.enabled() ?? false);
    let result: Awaited<ReturnType<typeof realTranscribe>>;
    try {
      result = await this.transcribe({
        ...cloudFlag(ep),
        ...(clean ? { clean: true } : {}),
        ...this.wordsFor(ep),
        baseUrl: ep.baseUrl,
        model: ep.model,
        apiKey: ep.apiKey,
        language,
        audio,
        filename: `${id}.wav`,
        // On a CPU a long note can take a while: give it time in proportion to its length.
        ...(ep.local ? { timeoutMs: Math.max(LOCAL_MIN_TIMEOUT_MS, 4 * note.durationMs) } : {}),
      });
    } finally {
      ep.release();
    }
    let text = cleanTranscript(result.text);
    if (clean) text = await this.tidy(text);
    try {
      this.d.store.setTranscript(id, text, result.language);
    } catch (e) {
      if (e instanceof Error && e.message === 'Note not found') return; // deleted mid-request
      throw e;
    }
    this.d.notesChanged();
    this.d.onTranscribed?.(id);
  }

  /** The text polished, or as it is when there's nothing to tidy or polish can't: a transcript is never lost to it. */
  private async tidy(text: string): Promise<string> {
    if (text.split(/\s+/).filter(Boolean).length < CLEANUP_MIN_WORDS) return text;
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        stop.abort();
        reject(new Error('cleanup timed out'));
      }, CLEANUP_TIMEOUT_MS);
    });
    try {
      return (await Promise.race([this.d.cleanup!.polish(text, stop.signal), timedOut])) ?? text;
    } catch (err) {
      log.info('[transcription] saved without cleanup:', err instanceof Error ? err.message : String(err));
      return text;
    } finally {
      clearTimeout(timer);
    }
  }

  /** The custom words in the shape the endpoint takes: key terms for the cloud, a prompt for Whisper. */
  private wordsFor(ep: Endpoint): { keyterms: string[] } | { prompt: string } | Record<string, never> {
    const words = this.d.words?.() ?? [];
    if (ep.cloud) return { keyterms: words };
    const prompt = glossaryPrompt(words);
    return prompt ? { prompt } : {};
  }

  private async readAudio(note: Note): Promise<Uint8Array> {
    try {
      return await this.readFile(this.d.store.absolutePath(note));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT')
        throw new Error(MISSING);
      throw e;
    }
  }
}
