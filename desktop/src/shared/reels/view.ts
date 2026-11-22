import type { ImportSummary, Reel, ReelCategory, ReelFetchKind, ReelFetchResult, ReelTranscribeResult, ReelUnsaveResult } from '../channels';
import { normalize } from '../search';

/**
 * The tab ('all' or a category id), Not watched, then the search box: every word must appear in the caption, hashtags,
 * creator or transcript.
 */
export function filterReels(reels: Reel[], tab: string, query: string, unwatchedOnly = false): Reel[] {
  const inTab = reels.filter((r) => (tab === 'all' || r.categoryId === tab) && (!unwatchedOnly || r.watchedAt === null));
  const words = normalize(query).replace(/[#@]/g, ' ').split(/\s+/).filter(Boolean);
  if (words.length === 0) return inTab;
  return inTab.filter((r) => {
    const text = normalize([r.caption, r.hashtags.join(' '), r.creator, r.creatorName, r.transcript ?? ''].join(' '));
    return words.every((w) => text.includes(w));
  });
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "Imported 87 new reels · 62 sorted · 25 in Other · 325 already here", without the zero parts. */
export function importSummaryText(s: ImportSummary): string {
  const parts = [s.added ? `Imported ${count(s.added, 'new reel')}` : 'No new reels'];
  if (s.sorted) parts.push(`${s.sorted} sorted`);
  if (s.toOther) parts.push(`${s.toOther} in Other`);
  if (s.alreadyHere) parts.push(`${s.alreadyHere} already here`);
  return parts.join(' · ');
}

/** The account picker: 'all', or the reels that account saved. */
export function byAccount(reels: Reel[], account: string): Reel[] {
  return account === 'all' ? reels : reels.filter((r) => r.accounts.includes(account));
}

/** Tab counts for the reels shown (the store's counts cover every account). */
export function withCounts(categories: ReelCategory[], reels: Reel[]): ReelCategory[] {
  const counts = new Map<string, number>();
  for (const r of reels) counts.set(r.categoryId, (counts.get(r.categoryId) ?? 0) + 1);
  return categories.map((c) => ({ ...c, count: counts.get(c.id) ?? 0 }));
}

const FETCH_STOPPED: Record<Exclude<ReelFetchKind, 'done'>, string> = {
  'signed-out': 'Instagram signed this account out. Sign in again to get its saved reels.',
  checkpoint: 'Instagram wants to check it’s you. Open Instagram, confirm, then try again.',
  'rate-limited': 'Instagram asked to slow down. Try again in a while.',
  offline: 'You’re offline. Try again when you’re connected.',
  error: 'Instagram didn’t answer as expected. Try again later.',
};

/** "@alice: Imported 3 new reels · …", or why it stopped (and what came in before it did). */
export function fetchResultText(r: ReelFetchResult): string {
  if (r.kind === 'done') {
    const parts = [importSummaryText(r.summary)];
    const { created, moved } = r.fromCollections;
    if (created.length) parts.push(`${count(created.length, 'category', 'categories')} from your collections`);
    if (moved) parts.push(created.length ? `${moved} moved into them` : `${moved} moved into your collections`);
    return `@${r.username}: ${parts.join(' · ')}`;
  }
  const before = r.summary.added ? ` (Imported ${count(r.summary.added, 'new reel')} first.)` : '';
  return `@${r.username}: ${FETCH_STOPPED[r.kind]}${before}`;
}

/** The toast after unsaving reels on Instagram. */
export function unsaveResultText(r: ReelUnsaveResult): string {
  const reels = (n: number) => `${n} reel${n === 1 ? '' : 's'}`;
  if (r.stillSaved === 0) return `Unsaved ${reels(r.unsaved)} on Instagram`;
  const why = r.signInAgain.length ? `: sign in again to ${r.signInAgain.map((u) => `@${u}`).join(', ')}` : ' on Instagram';
  if (r.unsaved === 0) return `Couldn't unsave ${reels(r.stillSaved)}${why}`;
  return `Unsaved ${reels(r.unsaved)} on Instagram · ${r.stillSaved} still saved, kept here`;
}

/** The toast after transcribing reels. */
export function transcribeResultText(r: ReelTranscribeResult): string {
  if (r.failed === 0) return r.done === 1 ? 'Transcribed' : `Transcribed ${r.done} reels`;
  const why = r.error ? `: ${r.error}` : '';
  if (r.done === 0) return `Couldn't transcribe${r.failed === 1 ? '' : ` ${r.failed} reels`}${why}`;
  return `Transcribed ${r.done} · ${r.failed} couldn't be${why}`;
}
