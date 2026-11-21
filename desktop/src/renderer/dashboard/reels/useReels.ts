import { useCallback, useEffect, useState } from 'react';
import type { Reel, ReelCategory } from '../../../shared/channels';

const api = window.dashboardApi;

/** The Reels tab's data, reloaded on reels:changed; a thumbnail that lands is patched in place. */
export function useReels() {
  const [reels, setReels] = useState<Reel[] | null>(null);
  const [categories, setCategories] = useState<ReelCategory[]>([]);
  const [autoSortAllowed, setAutoSortAllowed] = useState(false);

  const reload = useCallback(() => {
    api.reelsList().then(setReels);
    api.reelsCategories().then(setCategories);
    api.reelsAutoSortAllowed().then(setAutoSortAllowed);
  }, []);

  useEffect(() => {
    reload();
    // The plan is learned from /usage: ask for it so a fresh upgrade unlocks auto-sort here.
    api.cloudUsage().finally(() => api.reelsAutoSortAllowed().then(setAutoSortAllowed)).catch(() => undefined);
    const offChanged = api.onReelsChanged(reload);
    const offThumb = api.onReelThumb(({ id, thumb, media }) =>
      setReels((rs) => rs?.map((r) => (r.id === id ? { ...r, thumb, media } : r)) ?? rs),
    );
    window.addEventListener('focus', reload);
    return () => {
      offChanged();
      offThumb();
      window.removeEventListener('focus', reload);
    };
  }, [reload]);

  return { reels, categories, autoSortAllowed, reload };
}
