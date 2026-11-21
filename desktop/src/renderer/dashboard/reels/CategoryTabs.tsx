import { useState } from 'react';
import { MoreHorizontal } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import type { ReelCategory } from '../../../shared/channels';
import { getDragging, notifyDropped, setDragging } from '../dnd';

type Props = {
  categories: ReelCategory[];
  total: number;
  tab: string;
  onTab: (id: string) => void;
  onEdit: (c: ReelCategory) => void;
  onDelete: (c: ReelCategory) => void;
  onReorder: (ids: string[]) => void;
  onDropReels: (ids: string[], categoryId: string) => void;
  onSortOther: () => void;
};

/** All, the user's categories in order, Other last. Tabs reorder by dragging; dragged reels drop onto a tab. */
export function CategoryTabs({ categories, total, tab, onTab, onEdit, onDelete, onReorder, onDropReels, onSortOther }: Props) {
  const [over, setOver] = useState<string | null>(null);

  const accepts = (c: ReelCategory) => {
    const d = getDragging();
    return d?.kind === 'reels' || (d?.kind === 'reel-category' && !c.builtin && d.id !== c.id);
  };
  const drop = (c: ReelCategory) => {
    const d = getDragging();
    setOver(null);
    if (d?.kind === 'reels') onDropReels(d.ids, c.id);
    else if (d?.kind === 'reel-category' && !c.builtin) {
      const ids = categories.filter((x) => !x.builtin).map((x) => x.id).filter((id) => id !== d.id);
      ids.splice(ids.indexOf(c.id), 0, d.id);
      onReorder(ids);
    }
    notifyDropped();
  };

  return (
    <div role="tablist" aria-label="Categories" className="flex flex-wrap items-center gap-1 border-b pb-2">
      <TabButton label="All" count={total} active={tab === 'all'} onClick={() => onTab('all')} />
      {categories.map((c) => (
        <div
          key={c.id}
          className={cn('group flex items-center rounded-full', over === c.id && 'ring-2 ring-primary')}
          draggable={!c.builtin}
          onDragStart={(e) => {
            setDragging({ kind: 'reel-category', id: c.id });
            e.dataTransfer.effectAllowed = 'move';
          }}
          onDragEnd={() => setDragging(null)}
          onDragOver={(e) => {
            if (!accepts(c)) return;
            e.preventDefault();
            setOver(c.id);
          }}
          onDragLeave={() => setOver((o) => (o === c.id ? null : o))}
          onDrop={(e) => {
            e.preventDefault();
            drop(c);
          }}
        >
          <TabButton label={c.name} count={c.count} active={tab === c.id} onClick={() => onTab(c.id)} />
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={`${c.name} options`}
              className={cn(
                'grid h-6 place-items-center overflow-hidden rounded-full text-muted-foreground hover:bg-accent',
                // Takes room only when shown, so inactive tabs sit evenly spaced.
                tab === c.id ? 'w-6' : 'w-0 group-hover:w-6 focus-visible:w-6',
              )}
            >
              <MoreHorizontal className="h-3.5 w-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {c.builtin ? (
                <DropdownMenuItem onSelect={onSortOther}>Sort Other now</DropdownMenuItem>
              ) : (
                <>
                  <DropdownMenuItem onSelect={() => onEdit(c)}>Rename or edit keywords</DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem className="text-destructive" onSelect={() => onDelete(c)}>
                    Delete
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ))}
    </div>
  );
}

function TabButton({ label, count, active, onClick }: { label: string; count: number; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(
        'flex items-center gap-1.5 rounded-full px-3 py-1 text-sm transition-colors',
        active ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-accent hover:text-foreground',
      )}
    >
      {label}
      <span className={cn('text-xs tabular-nums', active ? 'text-primary-foreground/70' : 'text-muted-foreground/70')}>{count}</span>
    </button>
  );
}
