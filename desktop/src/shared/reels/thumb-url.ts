/** A reel thumbnail's file name: its shortcode plus .jpg; vn-reel:// serves nothing else. */
export const REEL_THUMB_RE = /^[A-Za-z0-9_-]{5,40}\.jpg$/;

export const reelThumbUrl = (shortcode: string) => `vn-reel://${shortcode}.jpg`;
