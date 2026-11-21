import { BrowserWindow, nativeImage, net, session } from 'electron';
import type { PosterResult, PosterSource } from './thumb-queue';

// Never an Instagram login: a throwaway, in-memory session (no "persist:" prefix).
const PARTITION = 'reels-public';
const LOAD_TIMEOUT_MS = 20_000;
const RENDER_WAIT_MS = 8000;
// The <video> appears after the poster; until then a reel looks like a photo.
const VIDEO_WAIT_MS = 3000;
const POLL_MS = 500;
const SIZE = 480;

const embedUrl = (shortcode: string) => `https://www.instagram.com/p/${shortcode}/embed/`;

/** What the rendered embed shows (Task 1's probe: the poster is img.EmbeddedMediaImage). */
const READ_PAGE = `(() => {
  const img = document.querySelector('img.EmbeddedMediaImage');
  const video = document.querySelector('video');
  const text = document.body ? document.body.innerText : '';
  return {
    poster: (img && (img.currentSrc || img.src)) || (video && video.poster) || null,
    video: !!video || /Watch on Instagram/i.test(text),
    gone: /may be broken|may have been removed/i.test(text),
  };
})()`;

type Page = { poster: string | null; video: boolean; gone: boolean };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Centre square, 480 px, JPEG: what a grid tile shows. */
function toTile(bytes: Buffer): Buffer | null {
  const img = nativeImage.createFromBuffer(bytes);
  if (img.isEmpty()) return null;
  const { width, height } = img.getSize();
  const side = Math.min(width, height);
  const square = img.crop({ x: Math.floor((width - side) / 2), y: Math.floor((height - side) / 2), width: side, height: side });
  return square.resize({ width: SIZE, height: SIZE, quality: 'good' }).toJPEG(80);
}

/** Loads each reel's public embed page in one hidden window and saves its poster image. */
export function createPosterSource(): PosterSource & { close(): void } {
  const ses = session.fromPartition(PARTITION);
  let win: BrowserWindow | null = null;
  let status = 0;

  const window = () => {
    if (win && !win.isDestroyed()) return win;
    win = new BrowserWindow({
      show: false,
      width: 540,
      height: 960,
      webPreferences: { partition: PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    win.webContents.setAudioMuted(true);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('did-navigate', (_e, _url, code) => (status = code));
    return win;
  };

  const load = async (w: BrowserWindow, url: string): Promise<'ok' | 'failed'> => {
    status = 0;
    const timeout = sleep(LOAD_TIMEOUT_MS).then(() => 'failed' as const);
    const loaded = w.loadURL(url, { extraHeaders: 'Accept-Language: en-US\n' }).then(
      () => 'ok' as const,
      () => 'failed' as const,
    );
    return Promise.race([loaded, timeout]);
  };

  const read = async (w: BrowserWindow): Promise<Page> => {
    let page: Page = { poster: null, video: false, gone: false };
    let posterAt: number | null = null;
    for (let waited = 0; waited <= RENDER_WAIT_MS + VIDEO_WAIT_MS; waited += POLL_MS) {
      page = (await w.webContents.executeJavaScript(READ_PAGE)) as Page;
      if (page.gone && !page.poster) return page;
      if (page.poster) {
        posterAt ??= waited;
        if (page.video || waited - posterAt >= VIDEO_WAIT_MS) return page;
      } else if (waited >= RENDER_WAIT_MS) return page;
      await sleep(POLL_MS);
    }
    return page;
  };

  return {
    async fetch(shortcode: string): Promise<PosterResult> {
      if (!net.isOnline()) return { kind: 'offline' };
      const w = window();
      if ((await load(w, embedUrl(shortcode))) === 'failed') return net.isOnline() ? { kind: 'retry' } : { kind: 'offline' };
      if (status === 429) return { kind: 'retry', rateLimited: true };
      if (status >= 400) return { kind: 'retry' };
      const page = await read(w);
      if (page.gone && !page.poster) return { kind: 'gone' };
      if (!page.poster) return { kind: 'retry' };
      const res = await ses.fetch(page.poster).catch(() => null);
      if (!res) return net.isOnline() ? { kind: 'retry' } : { kind: 'offline' };
      if (res.status === 429) return { kind: 'retry', rateLimited: true };
      if (!res.ok) return { kind: 'retry' };
      const tile = toTile(Buffer.from(await res.arrayBuffer()));
      if (!tile) return { kind: 'retry' };
      return { kind: 'ok', jpeg: tile, media: page.video ? 'video' : 'image' };
    },
    close() {
      if (win && !win.isDestroyed()) win.destroy();
      win = null;
    },
  };
}
