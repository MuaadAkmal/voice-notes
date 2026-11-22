import { BrowserWindow, nativeImage, net, session } from 'electron';
import { loadFailure } from './load-errors';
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

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Chromium's error name from a rejected load or fetch (`code`, or "net::ERR_…" in the message). */
export const netError =(e: unknown): string | undefined =>
  (e as { code?: string })?.code ?? /ERR_[A-Z_]+/.exec(String((e as Error)?.message ?? ''))?.[0];
const failed = (code: string | undefined): PosterResult =>
  !net.isOnline() || loadFailure(code) === 'offline' ? { kind: 'offline' } : { kind: 'retry' };

/** Centre square, 480 px, JPEG: what a grid tile shows. */
function toTile(bytes: Buffer): Buffer | null {
  const img = nativeImage.createFromBuffer(bytes);
  if (img.isEmpty()) return null;
  const { width, height } = img.getSize();
  const side = Math.min(width, height);
  const square = img.crop({ x: Math.floor((width - side) / 2), y: Math.floor((height - side) / 2), width: side, height: side });
  return square.resize({ width: SIZE, height: SIZE, quality: 'good' }).toJPEG(80);
}

export type EmbedWindow = {
  /** The window, made again if it was closed. */
  window(): BrowserWindow;
  /** null when the page loaded, else Chromium's error name ('timeout' for our own limit). */
  load(url: string): Promise<string | undefined | null>;
  /** The HTTP status of the last load. */
  status(): number;
  close(): void;
};

/** One hidden, muted window in the in-memory partition that may only show Instagram's pages. */
export function hiddenEmbedWindow(): EmbedWindow {
  const ses = session.fromPartition(PARTITION);
  // Instagram's page runs invisibly here: it gets no mic, camera, location or notifications.
  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);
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
    // Only Instagram's embed pages: a redirect or script can't take the window anywhere else.
    win.webContents.on('will-navigate', (e, url) => {
      if (!url.startsWith('https://www.instagram.com/')) e.preventDefault();
    });
    win.webContents.on('did-navigate', (_e, _url, code) => (status = code));
    return win;
  };

  return {
    window,
    async load(url) {
      status = 0;
      const timeout = sleep(LOAD_TIMEOUT_MS).then(() => 'timeout');
      const loaded = window()
        .loadURL(url, { extraHeaders: 'Accept-Language: en-US\n' })
        .then(
          () => null,
          (e: unknown) => netError(e),
        );
      return Promise.race([loaded, timeout]);
    },
    status: () => status,
    close() {
      if (win && !win.isDestroyed()) win.destroy();
      win = null;
    },
  };
}

/** Loads each reel's public embed page in one hidden window and saves its poster image. */
export function createPosterSource(): PosterSource & { fromUrl(url: string, media: 'video' | 'image'): Promise<PosterResult>; close(): void } {
  const ses = session.fromPartition(PARTITION);
  const embed = hiddenEmbedWindow();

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

  /** An image file (from the embed page, or a signed-in account's media info) as a tile. */
  const fromUrl = async (url: string, media: 'video' | 'image'): Promise<PosterResult> => {
    let res: Response;
    try {
      res = await ses.fetch(url);
    } catch (e) {
      return failed(netError(e));
    }
    if (res.status === 429) return { kind: 'retry', rateLimited: true };
    if (!res.ok) return { kind: 'retry' };
    const tile = toTile(Buffer.from(await res.arrayBuffer()));
    if (!tile) return { kind: 'retry' };
    return { kind: 'ok', jpeg: tile, media };
  };

  return {
    async fetch(shortcode: string): Promise<PosterResult> {
      if (!net.isOnline()) return { kind: 'offline' };
      const error = await embed.load(embedUrl(shortcode));
      if (error !== null) return failed(error);
      if (embed.status() === 429) return { kind: 'retry', rateLimited: true };
      if (embed.status() >= 400) return { kind: 'retry' };
      const page = await read(embed.window());
      if (page.gone && !page.poster) return { kind: 'gone' };
      if (!page.poster || !page.poster.startsWith('https://')) return { kind: 'retry' };
      return fromUrl(page.poster, page.video ? 'video' : 'image');
    },
    fromUrl,
    close: () => embed.close(),
  };
}
