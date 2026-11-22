import { Notification } from 'electron';

// The water reminder as a Windows toast: Drank (logs a glass) and Skip; a click opens the Fitness tab.
// Under VOICE_NOTES_TEST=1 nothing is shown; the text is recorded in `waterShown` for Playwright.

export const waterShown: string[] = [];
// Kept alive until closed: a garbage-collected Notification loses its click and action handlers.
const shown = new Set<Notification>();

export function showWaterReminder(text: string, on: { drank(): void; open(): void }): void {
  if (process.env.VOICE_NOTES_TEST === '1') {
    waterShown.push(text);
    return;
  }
  if (!Notification.isSupported()) return;
  const n = new Notification({
    title: 'Water',
    body: text,
    actions: [
      { type: 'button', text: 'Drank' },
      { type: 'button', text: 'Skip' },
    ],
  });
  n.on('action', (e) => {
    if ((e as unknown as { actionIndex?: number }).actionIndex === 0) on.drank();
  });
  n.on('click', () => on.open());
  n.on('close', () => shown.delete(n));
  shown.add(n);
  n.show();
}
