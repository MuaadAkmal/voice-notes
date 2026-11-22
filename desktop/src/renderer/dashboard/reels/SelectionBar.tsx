import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { ReelCategory } from '../../../shared/channels';

/** "12 selected · Move to… · Remove · Unsave · Transcribe · Select all in this tab · Cancel", pinned to the bottom of the page. */
export function SelectionBar({
  count,
  categories,
  onMove,
  onNewCategory,
  onRemove,
  onUnsave,
  onTranscribe,
  onSelectAll,
  onCancel,
}: {
  count: number;
  categories: ReelCategory[];
  onMove: (categoryId: string) => void;
  onNewCategory: () => void;
  onRemove: () => void;
  onUnsave: () => void;
  onTranscribe: () => void;
  onSelectAll: () => void;
  onCancel: () => void;
}) {
  return (
    <div
      data-testid="reel-selection-bar"
      className="sticky bottom-4 z-10 mx-auto mt-4 flex w-fit flex-wrap items-center gap-2 rounded-full border bg-card px-4 py-2 shadow-lg"
    >
      <span className="text-sm font-medium tabular-nums">{count} selected</span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" disabled={count === 0}>
            Move to…
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="center" side="top">
          {categories.map((c) => (
            <DropdownMenuItem key={c.id} onSelect={() => onMove(c.id)}>
              {c.name}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={onNewCategory}>New category…</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Button size="sm" variant="outline" disabled={count === 0} onClick={onRemove}>
        Remove
      </Button>
      <Button size="sm" variant="outline" disabled={count === 0} onClick={onUnsave}>
        Unsave on Instagram
      </Button>
      <Button size="sm" variant="outline" disabled={count === 0} onClick={onTranscribe}>
        Transcribe
      </Button>
      <Button size="sm" variant="ghost" onClick={onSelectAll}>
        Select all in this tab
      </Button>
      <Button size="sm" variant="ghost" onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );
}
