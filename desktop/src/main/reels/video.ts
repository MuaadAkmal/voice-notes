import { net } from 'electron';
import type { ReelVideo } from '../../shared/channels';
import { loadFailure } from './load-errors';
import { hiddenEmbedWindow, sleep } from './poster';
import { isReelVideoUrl } from './video-cache';

const WAIT_MS = 10_000;
const POLL_MS = 400;

/** The embed's <video> file once it has one; "Watch on Instagram" (licensed music) or a gone post without. */
const READ_VIDEO = `(() => {
  const video = document.querySelector('video');
  const text = document.body ? document.body.innerText : '';
  return {
    src: (video && (video.currentSrc || video.src)) || '',
    onlyOnInstagram: !video && /Watch on Instagram/i.test(text),
    gone: /may be broken|may have been removed/i.test(text),
  };
})()`;

type Read = { src: string; onlyOnInstagram: boolean; gone: boolean };

/** Reads a reel's video link from its public embed page, in its own hidden window (thumbnails keep theirs). */
export function createVideoSource(): { resolve(shortcode: string): Promise<ReelVideo>; close(): void } {
  const embed = hiddenEmbedWindow();
  return {
    async resolve(shortcode) {
      if (!net.isOnline()) return { kind: 'offline' };
      const error = await embed.load(`https://www.instagram.com/p/${shortcode}/embed/`);
      if (error !== null) return loadFailure(error) === 'offline' || !net.isOnline() ? { kind: 'offline' } : { kind: 'error' };
      if (embed.status() >= 400) return { kind: 'error' };
      try {
        for (let waited = 0; waited <= WAIT_MS; waited += POLL_MS) {
          const page = (await embed.window().webContents.executeJavaScript(READ_VIDEO)) as Read;
          if (page.src.startsWith('https://')) return isReelVideoUrl(page.src) ? { kind: 'ok', url: page.src } : { kind: 'error' };
          if (page.gone) return { kind: 'gone' };
          // The "Watch on Instagram" card can show before a <video> would; give it a moment to be sure.
          if (page.onlyOnInstagram && waited >= 2000) return { kind: 'none' };
          await sleep(POLL_MS);
        }
        return { kind: 'error' };
      } finally {
        // The embed starts playing (muted) and downloading the video itself: stop it once the link is read.
        void embed.window().loadURL('about:blank').catch(() => {});
      }
    },
    close: () => embed.close(),
  };
}
