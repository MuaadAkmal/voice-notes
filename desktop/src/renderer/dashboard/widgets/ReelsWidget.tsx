import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import type { Reel } from '../../../shared/channels';
import { weekDigest } from '../../../shared/reels/digest';

const api = window.dashboardApi;

/** Reels this week (this PC's): saved in the last 7 days, still not watched, transcribed; a button to watch the new ones. */
export function ReelsWidget({ onWatchUnwatched }: { onWatchUnwatched: () => void }) {
  const [reels, setReels] = useState<Reel[] | null>(null);
  useEffect(() => {
    const load = () => void api.reelsList().then(setReels);
    load();
    return api.onReelsChanged(load);
  }, []);

  if (!reels) return null;
  const d = weekDigest(reels, Date.now());
  const rows: [string, number][] = [
    ['Saved this week', d.saved],
    ['Not watched yet', d.savedUnwatched],
    ['Transcribed', d.transcribed],
  ];
  return (
    <div className="flex h-full flex-col gap-2 text-xs" data-testid="reels-widget">
      <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1">
        {rows.map(([label, n]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="text-right font-medium tabular-nums">{n}</dd>
          </div>
        ))}
      </dl>
      <p className="text-muted-foreground/80">{d.unwatched ? `${d.unwatched} not watched in all` : 'Everything is watched'}</p>
      {d.unwatched > 0 && (
        <Button size="sm" variant="outline" className="mt-auto" onClick={onWatchUnwatched}>
          Watch the new ones
        </Button>
      )}
    </div>
  );
}
