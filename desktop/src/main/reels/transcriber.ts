import type { ReelTranscribeResult, ReelVideo } from '../../shared/channels';
import type { ReelStore } from '../store/reel-store';

type Deps = {
  store: Pick<ReelStore, 'get' | 'setTranscript'>;
  /** The reel's video file link (the feed's cache: the embed page, else a signed-in account). */
  video: (shortcode: string) => Promise<ReelVideo>;
  download: (url: string) => Promise<Uint8Array>;
  /** The dashboard decodes the file's sound to 16 kHz mono WAV, as for voice notes. */
  toWav: (bytes: Uint8Array, mimeType: string) => Promise<Uint8Array>;
  /** The user's transcription provider (Cloud counts the minutes); throws its own readable errors. */
  transcribe: (wav: Uint8Array, name: string) => Promise<string>;
  changed: () => void;
};

const NO_VIDEO: Record<Exclude<ReelVideo['kind'], 'ok'>, string> = {
  none: "Instagram doesn't share this reel's video here. Sign in to Instagram and try again",
  gone: 'This reel is no longer on Instagram',
  offline: "You're offline",
  error: "Couldn't get this reel's video",
};

/**
 * Reels transcribed on demand only (never in the background), one at a time: the video file comes down, its sound
 * goes to the user's own transcription provider, and the text is kept on the reel.
 */
export function createReelTranscriber(d: Deps) {
  let queue: Promise<unknown> = Promise.resolve();
  const running = new Map<string, Promise<string>>();

  const run = async (id: string): Promise<string> => {
    const reel = d.store.get(id);
    if (!reel) throw new Error('That reel is no longer here');
    if (reel.media === 'image') throw new Error("It's a photo: there's nothing to hear");
    const video = await d.video(reel.shortcode);
    if (video.kind !== 'ok') throw new Error(NO_VIDEO[video.kind]);
    const bytes = await d.download(video.url);
    let wav: Uint8Array;
    try {
      wav = await d.toWav(bytes, 'video/mp4');
    } catch {
      throw new Error("Couldn't read this reel's sound");
    }
    const text = await d.transcribe(wav, `${reel.shortcode}.wav`);
    d.store.setTranscript(id, text);
    d.changed();
    return text;
  };

  /** One reel's transcript (asked twice while running: the same job). */
  const one = (id: string): Promise<string> => {
    const already = running.get(id);
    if (already) return already;
    const job = queue.then(() => run(id)).finally(() => running.delete(id));
    queue = job.catch(() => undefined);
    running.set(id, job);
    return job;
  };

  return {
    one,
    async many(ids: string[]): Promise<ReelTranscribeResult> {
      const result: ReelTranscribeResult = { done: 0, failed: 0, error: null };
      for (const id of ids) {
        try {
          await one(id);
          result.done++;
        } catch (e) {
          result.failed++;
          result.error ??= e instanceof Error ? e.message : String(e);
        }
      }
      return result;
    },
  };
}

export type ReelTranscriber = ReturnType<typeof createReelTranscriber>;
