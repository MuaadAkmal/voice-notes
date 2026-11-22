import { Notification } from 'electron';

// The Monday reels digest as a Windows toast; a click opens Reels with Not watched on.
// Under VOICE_NOTES_TEST=1 nothing is shown; the text is recorded in `digestsShown` for Playwright.

export const digestsShown: string[] = [];
// Kept alive until closed: a garbage-collected Notification loses its click handler.
const shown = new Set<Notification>();

export function showReelsDigest(text: string, open: () => void): void {
  if (process.env.VOICE_NOTES_TEST === '1') {
    digestsShown.push(text);
    return;
  }
  if (!Notification.isSupported()) return;
  const n = new Notification({ title: 'Your reels this week', body: text });
  n.on('click', () => open());
  n.on('close', () => shown.delete(n));
  shown.add(n);
  n.show();
}
