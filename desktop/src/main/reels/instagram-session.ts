import { BrowserWindow, session, shell } from 'electron';
import {
  collectionsFromLinks,
  IG_APP_ID,
  SELF_PATH,
  UNKNOWN_USERNAME,
  usernameFromSelf,
  type IgCollection,
  type IgResponse,
  type UnsaveOutcome,
} from '../../shared/reels/instagram';
import type { InstagramSide } from './instagram-accounts';

const IG = 'https://www.instagram.com';
const LOGIN_URL = `${IG}/accounts/login/`;
// The lightest page on instagram.com: API requests from it are same-origin, carrying the session as the site's do.
const API_PAGE = `${IG}/robots.txt`;

const configured = new Set<string>();

/** Instagram's pages in this session get no mic, camera, location or notifications. */
export function lockDownSession(partition: string): Electron.Session {
  const ses = session.fromPartition(partition);
  if (!configured.has(partition)) {
    configured.add(partition);
    ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    ses.setPermissionCheckHandler(() => false);
  }
  return ses;
}

const hostOf = (url: string) => {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' ? u.hostname : null;
  } catch {
    return null;
  }
};
/** Where the sign-in window may go: Instagram, and Facebook for "Log in with Facebook". */
const signInHost = (url: string) => {
  const h = hostOf(url);
  return !!h && (h === 'instagram.com' || h.endsWith('.instagram.com') || h === 'facebook.com' || h.endsWith('.facebook.com'));
};
const openOutside = (url: string) => {
  if (hostOf(url)) void shell.openExternal(url);
};

async function cookie(ses: Electron.Session, name: string): Promise<string | null> {
  const [c] = await ses.cookies.get({ url: IG, name });
  if (!c?.value) return null;
  if (c.expirationDate !== undefined && c.expirationDate * 1000 < Date.now()) return null;
  return c.value;
}

/** A request made from inside an instagram.com page, with the headers the site's own requests carry. */
const apiRequest = (path: string) => `(() => {
  const csrf = (document.cookie.match(/(?:^|; )csrftoken=([^;]+)/) || [])[1] || '';
  return fetch(${JSON.stringify(path)}, {
    headers: { 'X-IG-App-ID': ${JSON.stringify(IG_APP_ID)}, 'X-Requested-With': 'XMLHttpRequest', 'X-CSRFToken': csrf },
    redirect: 'manual',
    credentials: 'include',
  }).then(async (r) => ({ status: r.type === 'opaqueredirect' ? 0 : r.status, json: await r.json().catch(() => null) }));
})()`;

function hiddenApiPage(partition: string) {
  let win: BrowserWindow | null = null;
  let ready: Promise<void> | null = null;
  const open = () => {
    if (win && !win.isDestroyed() && ready) return ready;
    lockDownSession(partition);
    win = new BrowserWindow({ show: false, webPreferences: { partition, sandbox: true, contextIsolation: true, nodeIntegration: false } });
    win.webContents.setAudioMuted(true);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    ready = win.loadURL(API_PAGE);
    return ready;
  };
  return {
    async get(path: string): Promise<IgResponse> {
      if (!path.startsWith('/api/v1/')) throw new Error('Not an Instagram API path');
      await open();
      return (await win!.webContents.executeJavaScript(apiRequest(path))) as IgResponse;
    },
    close() {
      if (win && !win.isDestroyed()) win.destroy();
      win = null;
      ready = null;
    },
  };
}

/** The username for this Instagram user id, from the session that just signed in. */
async function usernameOf(partition: string, igUserId: string): Promise<string> {
  const page = hiddenApiPage(partition);
  try {
    const self = usernameFromSelf((await page.get(SELF_PATH)).json);
    if (self) return self;
    const res = await page.get(`/api/v1/users/${encodeURIComponent(igUserId)}/info/`);
    const user = (res.json as { user?: { username?: unknown } } | null)?.user;
    return typeof user?.username === 'string' && user.username ? user.username : UNKNOWN_USERNAME;
  } catch {
    return UNKNOWN_USERNAME;
  } finally {
    page.close();
  }
}

const COLLECTION_LINKS = `[...document.querySelectorAll('a[href*="/saved/"]')]
  .map((a) => ({ href: a.getAttribute('href') || '', label: a.getAttribute('aria-label') || a.innerText || '' }))`;
const SAVED_WAIT_MS = 10_000;

/** The collections on the account's Saved page, read from its links in a hidden window (the page lists them over GraphQL). */
async function savedCollections(partition: string): Promise<IgCollection[]> {
  const api = hiddenApiPage(partition);
  let username: string | null;
  try {
    username = usernameFromSelf((await api.get(SELF_PATH)).json);
  } finally {
    api.close();
  }
  if (!username) return [];
  lockDownSession(partition);
  const win = new BrowserWindow({ show: false, width: 1200, height: 900, webPreferences: { partition, sandbox: true, contextIsolation: true, nodeIntegration: false } });
  win.webContents.setAudioMuted(true);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(`${IG}/`)) e.preventDefault();
  });
  try {
    await win.loadURL(`${IG}/${encodeURIComponent(username)}/saved/`);
    const read = async () => collectionsFromLinks((await win.webContents.executeJavaScript(COLLECTION_LINKS)) as { href: string; label: string }[]);
    let found: IgCollection[] = [];
    for (let waited = 0; waited < SAVED_WAIT_MS && found.length === 0; waited += 500) {
      await new Promise((r) => setTimeout(r, 500));
      found = await read();
    }
    if (found.length === 0) return [];
    // The rest can come in a moment after the first; a long list further down the page.
    await win.webContents.executeJavaScript('window.scrollTo(0, document.body.scrollHeight)');
    await new Promise((r) => setTimeout(r, 2000));
    return await read();
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
}

// The post's bookmark: "Remove" while saved, "Save" once not (English labels; another language reads as failed).
const BOOKMARK = `(() => { const s = document.querySelector('svg[aria-label="Remove"], svg[aria-label="Save"]'); return s ? s.getAttribute('aria-label') : null; })()`;
const PRESS_REMOVE = `(() => { const s = document.querySelector('svg[aria-label="Remove"]'); const b = s && (s.closest('[role=button],button') || s.parentElement); if (!b) return false; b.click(); return true; })()`;

/**
 * Unsaves a post the way a person does: its page, signed in, in a hidden window, and a press on its bookmark.
 * The API's save routes are gone (404); the site's own button sends its current unsave call.
 */
async function pressUnsave(partition: string, shortcode: string): Promise<UnsaveOutcome> {
  lockDownSession(partition);
  const win = new BrowserWindow({ show: false, width: 1200, height: 900, webPreferences: { partition, sandbox: true, contextIsolation: true, nodeIntegration: false } });
  win.webContents.setAudioMuted(true);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(`${IG}/`)) e.preventDefault();
  });
  const poll = async (want: (label: string | null) => boolean, ms: number) => {
    for (let waited = 0; waited < ms; waited += 400) {
      await new Promise((r) => setTimeout(r, 400));
      const label = (await win.webContents.executeJavaScript(BOOKMARK)) as string | null;
      if (want(label)) return label;
    }
    return null;
  };
  try {
    await win.loadURL(`${IG}/p/${encodeURIComponent(shortcode)}/`).catch(() => undefined);
    if (win.webContents.getURL().includes('/accounts/login')) return 'signed-out';
    const label = await poll((l) => l !== null, SAVED_WAIT_MS);
    if (label === 'Save') return 'not-saved';
    if (label !== 'Remove' || !(await win.webContents.executeJavaScript(PRESS_REMOVE))) return 'failed';
    return (await poll((l) => l === 'Save', 6000)) === 'Save' ? 'unsaved' : 'failed';
  } catch {
    return 'failed';
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
}

/** Real Instagram: its login page in a small window, and API requests from a hidden instagram.com page. */
export function createInstagramSide(parent: () => BrowserWindow | null): InstagramSide {
  return {
    signIn(partition) {
      const ses = lockDownSession(partition);
      const owner = parent();
      const win = new BrowserWindow({
        width: 460,
        height: 720,
        title: 'Sign in to Instagram',
        autoHideMenuBar: true,
        ...(owner && !owner.isDestroyed() ? { parent: owner } : {}),
        webPreferences: { partition, sandbox: true, contextIsolation: true, nodeIntegration: false },
      });
      win.webContents.setWindowOpenHandler(({ url }) => {
        openOutside(url);
        return { action: 'deny' };
      });
      const guard = (e: Electron.Event, url: string) => {
        if (signInHost(url)) return;
        e.preventDefault();
        openOutside(url);
      };
      win.webContents.on('will-navigate', guard);
      win.webContents.on('will-redirect', guard);

      return new Promise((resolve) => {
        let done = false;
        const check = async () => {
          if (done) return;
          const [sessionId, userId] = await Promise.all([cookie(ses, 'sessionid'), cookie(ses, 'ds_user_id')]);
          if (done || !sessionId || !userId) return;
          done = true;
          ses.cookies.off('changed', onCookie);
          if (!win.isDestroyed()) win.destroy();
          resolve({ igUserId: userId, username: await usernameOf(partition, userId) });
        };
        const onCookie = () => void check();
        ses.cookies.on('changed', onCookie);
        win.on('closed', () => {
          ses.cookies.off('changed', onCookie);
          if (!done) {
            done = true;
            resolve(null);
          }
        });
        void win.loadURL(LOGIN_URL).catch(() => undefined);
      });
    },

    async signedIn(partition) {
      return (await cookie(lockDownSession(partition), 'sessionid')) !== null;
    },

    async clear(partition) {
      const ses = session.fromPartition(partition);
      await ses.clearStorageData();
      await ses.clearCache();
    },

    unsave: (partition, shortcode) => pressUnsave(partition, shortcode),

    collections: (partition) => savedCollections(partition),

    client: (partition) => hiddenApiPage(partition),
  };
}
