import type { ReelCategory } from '../channels';
import { normalize } from '../search';

export type SortInput = { creator: string; caption: string; hashtags: string[]; collections: string[] };
type Category = Pick<ReelCategory, 'id' | 'name' | 'keywords' | 'position' | 'builtin'>;

const HASHTAG_SCORE = 3;
const COLLECTION_SCORE = 3;
const CAPTION_SCORE = 1;

const words = (s: string) => normalize(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Whole-word occurrences of `term` (one or more words) in `text`'s words. */
function countPhrase(text: string[], term: string[]): number {
  if (term.length === 0) return 0;
  let n = 0;
  for (let i = 0; i + term.length <= text.length; i++) if (term.every((w, k) => text[i + k] === w)) n++;
  return n;
}

/**
 * Where a new reel goes (spec, Auto-sort): the category the user last moved this creator's reels to, else the
 * category whose name or keywords score highest in its hashtags (prefix, 3), collection names (whole words, 3)
 * and caption (whole words, 1), ties to the earliest tab, else Other.
 */
export function chooseCategory(
  reel: SortInput,
  categories: Category[],
  creatorMemory: Map<string, string>,
): { categoryId: string; matched: boolean } {
  const other = categories.find((c) => c.builtin);
  const mine = categories.filter((c) => !c.builtin).sort((a, b) => a.position - b.position);

  const remembered = reel.creator ? creatorMemory.get(reel.creator) : undefined;
  if (remembered && mine.some((c) => c.id === remembered)) return { categoryId: remembered, matched: true };

  const tags = reel.hashtags.map((t) => normalize(t.replace(/^#/, '')));
  const caption = words(reel.caption);
  const collections = reel.collections.map(words);

  let best: { id: string; score: number } | null = null;
  for (const c of mine) {
    let score = 0;
    for (const raw of [c.name, ...c.keywords]) {
      const term = words(raw);
      if (term.length === 0) continue;
      const joined = term.join('');
      score += HASHTAG_SCORE * tags.filter((t) => t.startsWith(joined)).length;
      score += COLLECTION_SCORE * collections.filter((w) => countPhrase(w, term) > 0).length;
      score += CAPTION_SCORE * countPhrase(caption, term);
    }
    if (score > 0 && (!best || score > best.score)) best = { id: c.id, score };
  }
  if (best) return { categoryId: best.id, matched: true };
  return { categoryId: other?.id ?? 'other', matched: false };
}
