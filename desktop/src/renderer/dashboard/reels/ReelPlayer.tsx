import { useEffect } from 'react';
import { ChevronLeft, ChevronRight, ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { Reel, ReelCategory } from '../../../shared/channels';

type Props = {
  reel: Reel | null;
  categories: ReelCategory[];
  hasPrev: boolean;
  hasNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  onMove: (categoryId: string) => void;
  onOpenExternal: () => void;
  onClose: () => void;
};

const embedUrl = (r: Reel) => `https://www.instagram.com/${r.url.includes('/p/') ? 'p' : 'reel'}/${r.shortcode}/embed/`;

/**
 * Instagram's own player beside what the export said about the reel. Some reels (licensed music) only offer
 * "Watch on Instagram" in the embed; the caption and the Open on Instagram button are there either way.
 */
export function ReelPlayer({ reel, categories, hasPrev, hasNext, onPrev, onNext, onMove, onOpenExternal, onClose }: Props) {
  useEffect(() => {
    if (!reel) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft' && hasPrev) onPrev();
      if (e.key === 'ArrowRight' && hasNext) onNext();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [reel, hasPrev, hasNext, onPrev, onNext]);

  return (
    <Dialog open={!!reel} onOpenChange={(o) => !o && onClose()}>
      <DialogContent data-testid="reel-player" className="max-h-[92vh] gap-0 overflow-hidden p-0 sm:max-w-4xl">
        {reel && (
          <div className="grid max-h-[92vh] grid-cols-1 md:grid-cols-[minmax(0,420px)_1fr]">
            <div className="relative flex items-center justify-center bg-black">
              <iframe
                key={reel.shortcode}
                title={`Reel by ${reel.creator || 'unknown'}`}
                src={embedUrl(reel)}
                allow="autoplay; encrypted-media; picture-in-picture"
                className="aspect-[9/16] h-full max-h-[92vh] w-full border-0 bg-white"
              />
              {hasPrev && (
                <button type="button" aria-label="Previous reel" onClick={onPrev} className="absolute left-2 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full bg-black/60 text-white hover:bg-black/80">
                  <ChevronLeft className="h-5 w-5" />
                </button>
              )}
              {hasNext && (
                <button type="button" aria-label="Next reel" onClick={onNext} className="absolute right-2 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full bg-black/60 text-white hover:bg-black/80">
                  <ChevronRight className="h-5 w-5" />
                </button>
              )}
            </div>
            <div className="flex min-h-0 flex-col gap-4 overflow-y-auto p-5">
              <div>
                <DialogTitle className="text-base">{reel.creator ? `@${reel.creator}` : 'Saved reel'}</DialogTitle>
                <DialogDescription>
                  {[reel.creatorName, `Saved ${new Date(reel.savedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`]
                    .filter(Boolean)
                    .join(' · ')}
                </DialogDescription>
              </div>
              {reel.caption && <p className="whitespace-pre-wrap break-words text-sm">{reel.caption}</p>}
              {reel.hashtags.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {reel.hashtags.map((t) => (
                    <span key={t} className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                      #{t}
                    </span>
                  ))}
                </div>
              )}
              <div className="mt-auto flex flex-wrap items-center gap-2 pt-2">
                <Select value={reel.categoryId} onValueChange={onMove}>
                  <SelectTrigger aria-label="Category" className="w-44">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {categories.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button variant="outline" onClick={onOpenExternal}>
                  <ExternalLink className="h-4 w-4" />
                  Open on Instagram
                </Button>
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
