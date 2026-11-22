// The feed shows licensed-music reels on Instagram's own reel page, in a <webview> main guards on every attach.

/** The in-memory session for the Instagram view when no account is signed in (Instagram then shows a sign-up popup). */
export const LOGGED_OUT_PARTITION = 'reels-web';
const ACCOUNT_PARTITION = /^persist:ig-[A-Za-z0-9-]+$/;
const REEL_PAGE = /^https:\/\/www\.instagram\.com\/reel\/[A-Za-z0-9_-]{5,40}\/$/;

export const instagramReelUrl = (shortcode: string) => `https://www.instagram.com/reel/${shortcode}/`;

/** Only a reel page, and only in a signed-in account's session (`known`) or the logged-out one. */
export function allowWebview(src: string, partition: string | undefined, known: (partition: string) => boolean): boolean {
  if (!REEL_PAGE.test(src) || !partition) return false;
  return partition === LOGGED_OUT_PARTITION || (ACCOUNT_PARTITION.test(partition) && known(partition));
}

/** An account that saved the reel, else any signed-in account, else logged out. */
export function viewPartition(savedBy: string[], accounts: { id: string; partition: string; signedIn: boolean }[]): string {
  const signedIn = accounts.filter((a) => a.signedIn);
  return (signedIn.find((a) => savedBy.includes(a.id)) ?? signedIn[0])?.partition ?? LOGGED_OUT_PARTITION;
}
