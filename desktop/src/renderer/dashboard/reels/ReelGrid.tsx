import { memo, useMemo, useRef } from 'react';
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
  onUnsave: (ids: string[]) => void;
  /** On demand only. */
  onTranscribe: (ids: string[]) => void;
  onMakePage: (r: Reel) => void;
  onSetWatched: (ids: string[], watched: boolean) => void;
};

type Actions = Omit<Props, 'reels' | 'categories' | 'selected' | 'selecting'> & { targets: (r: Reel) => string[] };

/**
 * A profile-style grid of square tiles, newest saved first. Tiles are memoised over one stable set of actions,
 * so a thumbnail landing (one every few seconds after an import) re-renders only its own tile.
 */
export function ReelGrid({ reels, categories, selected, selecting, ...handlers }: Props) {
  const latest = useRef({ ...handlers, selected });
  latest.current = { ...handlers, selected };
  const actions = useMemo<Actions>(
    () => ({
      onOpen: (r) => latest.current.onOpen(r),
      onSelectClick: (r, e) => latest.current.onSelectClick(r, e),
      onMove: (ids, categoryId) => latest.current.onMove(ids, categoryId),
      onOpenExternal: (r) => latest.current.onOpenExternal(r),
      onRemove: (ids) => latest.current.onRemove(ids),
      onUnsave: (ids) => latest.current.onUnsave(ids),
      onTranscribe: (ids) => latest.current.onTranscribe(ids),
      onMakePage: (r) => latest.current.onMakePage(r),
      onSetWatched: (ids, watched) => latest.current.onSetWatched(ids, watched),
      // Acting on a tile that is part of the selection acts on the whole selection.
      targets: (r) => (latest.current.selected.has(r.id) ? [...latest.current.selected] : [r.id]),
    }),
    [],
  );
  return (
    <div data-testid="reel-grid" className="grid grid-cols-2 gap-1 sm:grid-cols-3">
      {reels.map((r) => (
        <GridItem key={r.id} reel={r} categories={categories} selected={selected.has(r.id)} selecting={selecting} actions={actions} />
      ))}
    </div>
  );
}

const GridItem = memo(function GridItem({
  reel: r,
  categories,
  selected,
  selecting,
  actions,
}: {
  reel: Reel;
  categories: ReelCategory[];
  selected: boolean;
  selecting: boolean;
  actions: Actions;
}) {
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <ReelTile
          reel={r}
          selected={selected}
          selecting={selecting}
          onClick={(e) => (selecting || e.ctrlKey || e.metaKey || e.shiftKey ? actions.onSelectClick(r, e) : actions.onOpen(r))}
          onDragStart={(e) => {
            const ids = actions.targets(r);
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
              <ContextMenuItem key={c.id} disabled={c.id === r.categoryId && !selected} onSelect={() => actions.onMove(actions.targets(r), c.id)}>
                {c.name}
              </ContextMenuItem>
            ))}
          </ContextMenuSubContent>
        </ContextMenuSub>
        <ContextMenuItem onSelect={() => actions.onOpenExternal(r)}>Open on Instagram</ContextMenuItem>
        {(selected || (r.transcript === null && r.media !== 'image')) && (
          <ContextMenuItem onSelect={() => actions.onTranscribe(actions.targets(r))}>Transcribe</ContextMenuItem>
        )}
        <ContextMenuItem onSelect={() => actions.onMakePage(r)}>Make a page</ContextMenuItem>
        <ContextMenuItem onSelect={() => actions.onSetWatched(actions.targets(r), r.watchedAt === null)}>
          {r.watchedAt === null ? 'Mark as watched' : 'Mark as not watched'}
        </ContextMenuItem>
        <ContextMenuSeparator />
        {(r.accounts.length > 0 || selected) && (
          <ContextMenuItem className="text-destructive" onSelect={() => actions.onUnsave(actions.targets(r))}>
            Unsave on Instagram
          </ContextMenuItem>
        )}
        <ContextMenuItem className="text-destructive" onSelect={() => actions.onRemove(actions.targets(r))}>
          Remove from app
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
});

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
      data-watched={reel.watchedAt !== null}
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
      {reel.watchedAt === null && !selecting && (
        <span title="Not watched" className="absolute left-2 top-2 h-2.5 w-2.5 rounded-full bg-primary ring-2 ring-background/80" />
      )}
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
