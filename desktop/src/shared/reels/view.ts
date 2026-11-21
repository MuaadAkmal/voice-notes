import type { ImportSummary, Reel } from '../channels';
import { normalize } from '../search';

/** The tab ('all' or a category id), then the search box: every word must appear in the caption, hashtags or creator. */
export function filterReels(reels: Reel[], tab: string, query: string): Reel[] {
  const inTab = tab === 'all' ? reels : reels.filter((r) => r.categoryId === tab);
  const words = normalize(query).replace(/[#@]/g, ' ').split(/\s+/).filter(Boolean);
  if (words.length === 0) return inTab;
  return inTab.filter((r) => {
    const text = normalize([r.caption, r.hashtags.join(' '), r.creator, r.creatorName].join(' '));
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
