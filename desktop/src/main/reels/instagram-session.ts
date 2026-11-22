import { BrowserWindow, session, shell } from 'electron';
import { IG_APP_ID, SELF_PATH, UNKNOWN_USERNAME, usernameFromSelf, type IgResponse } from '../../shared/reels/instagram';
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

    client: (partition) => hiddenApiPage(partition),
  };
}
