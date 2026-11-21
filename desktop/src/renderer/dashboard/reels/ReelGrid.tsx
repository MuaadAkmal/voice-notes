import { Check, Image as ImageIcon } from 'lucide-react';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import { cn } from '@/lib/utils';
import type { Reel, ReelCategory } from '../../../shared/channels';
import { reelThumbUrl } from '../../../shared/reels/thumb-url';
import { REELS_MIME, setCountDragImage, setDragging } from '../dnd';

type Props = {
  reels: Reel[];
  categories: ReelCategory[];
  selected: Set<string>;
  selecting: boolean;
  onOpen: (r: Reel) => void;
  /** A click while selecting, or with Ctrl / Shift held. */
  onSelectClick: (r: Reel, e: React.MouseEvent) => void;
  onMove: (ids: string[], categoryId: string) => void;
  onOpenExternal: (r: Reel) => void;
  onRemove: (ids: string[]) => void;
};

/** A profile-style grid of square tiles, newest saved first. */
export function ReelGrid({ reels, categories, selected, selecting, onOpen, onSelectClick, onMove, onOpenExternal, onRemove }: Props) {
  // Acting on a tile that is part of the selection acts on the whole selection.
  const targets = (r: Reel) => (selected.has(r.id) ? [...selected] : [r.id]);
  return (
    <div data-testid="reel-grid" className="grid grid-cols-2 gap-1 sm:grid-cols-3">
      {reels.map((r) => (
        <ContextMenu key={r.id}>
          <ContextMenuTrigger asChild>
            <ReelTile
              reel={r}
              selected={selected.has(r.id)}
              selecting={selecting}
              onClick={(e) => (selecting || e.ctrlKey || e.metaKey || e.shiftKey ? onSelectClick(r, e) : onOpen(r))}
              onDragStart={(e) => {
                const ids = targets(r);
                setDragging({ kind: 'reels', ids });
                e.dataTransfer.setData(REELS_MIME, ids.join(','));
                e.dataTransfer.effectAllowed = 'move';
                setCountDragImage(e, ids.length, 'reels');
              }}
            />
          </ContextMenuTrigger>
          <ContextMenuContent>
            <ContextMenuSub>
              <ContextMenuSubTrigger>Move to</ContextMenuSubTrigger>
              <ContextMenuSubContent>
                {categories.map((c) => (
                  <ContextMenuItem key={c.id} disabled={c.id === r.categoryId && !selected.has(r.id)} onSelect={() => onMove(targets(r), c.id)}>
                    {c.name}
                  </ContextMenuItem>
                ))}
              </ContextMenuSubContent>
            </ContextMenuSub>
            <ContextMenuItem onSelect={() => onOpenExternal(r)}>Open on Instagram</ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem className="text-destructive" onSelect={() => onRemove(targets(r))}>
              Remove from app
            </ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
      ))}
    </div>
  );
}

const firstLine = (s: string) => s.split('\n').find((l) => l.trim())?.trim() ?? '';

function ReelTile({
  reel,
  selected,
  selecting,
  onClick,
  onDragStart,
  ...rest
}: {
  reel: Reel;
  selected: boolean;
  selecting: boolean;
  onClick: (e: React.MouseEvent) => void;
  onDragStart: (e: React.DragEvent) => void;
} & React.HTMLAttributes<HTMLButtonElement>) {
  const label = reel.creator ? `@${reel.creator}` : 'Reel';
  return (
    <button
      {...rest}
      type="button"
      draggable
      onDragStart={onDragStart}
      onDragEnd={() => setDragging(null)}
      onClick={onClick}
      aria-label={`${label}${reel.caption ? `: ${firstLine(reel.caption)}` : ''}`}
      aria-pressed={selecting ? selected : undefined}
      data-testid="reel-tile"
      data-thumb={reel.thumb}
      className={cn(
        'group relative aspect-square overflow-hidden bg-muted text-left outline-none focus-visible:ring-2 focus-visible:ring-ring',
        selected && 'ring-2 ring-primary ring-inset',
      )}
    >
      {reel.thumb === 'ready' ? (
        <img src={reelThumbUrl(reel.shortcode)} alt="" loading="lazy" draggable={false} className="h-full w-full object-cover" />
      ) : (
        <span className="absolute inset-0 grid place-items-center p-3 text-center text-xs text-muted-foreground">
          {reel.thumb === 'gone' ? 'Unavailable' : label}
        </span>
      )}
      {reel.media === 'image' && (
        <ImageIcon aria-label="Photo post" className="absolute right-2 top-2 h-4 w-4 text-white drop-shadow" />
      )}
      {/* Hover: who posted it and the caption's first line. */}
      <span className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 to-transparent p-2 pt-8 text-xs text-white opacity-0 transition-opacity group-hover:opacity-100">
        <span className="block font-medium">{label}</span>
        <span className="line-clamp-2 text-white/85">{firstLine(reel.caption)}</span>
      </span>
      {selecting && (
        <span
          className={cn(
            'absolute left-2 top-2 grid h-5 w-5 place-items-center rounded-full border-2 border-white shadow',
            selected ? 'bg-primary' : 'bg-black/20',
          )}
        >
          {selected && <Check className="h-3 w-3 text-primary-foreground" strokeWidth={3} />}
        </span>
      )}
    </button>
  );
}
