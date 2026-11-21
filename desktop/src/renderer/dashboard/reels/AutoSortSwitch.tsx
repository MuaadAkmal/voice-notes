import { useState } from 'react';
import { Switch } from '@/components/ui/switch';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { PlanButton } from '../PlanCard';

/** The auto-sort switch; on Free it carries a plan badge and explains instead of switching. */
export function AutoSortSwitch({ allowed, on, onChange }: { allowed: boolean; on: boolean; onChange: (on: boolean) => void }) {
  const [explain, setExplain] = useState(false);
  return (
    <>
      <label className="flex items-center gap-2 text-sm">
        <Switch
          aria-label="Auto-sort"
          checked={allowed && on}
          onCheckedChange={(v) => (allowed ? onChange(v) : setExplain(true))}
        />
        <span>Auto-sort</span>
        {!allowed && (
          <button
            type="button"
            onClick={() => setExplain(true)}
            className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary"
          >
            Standard / Pro
          </button>
        )}
      </label>
      <PlanExplainer open={explain} onClose={() => setExplain(false)} />
    </>
  );
}

export function PlanExplainer({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Auto-sort</DialogTitle>
          <DialogDescription>Auto-sort puts new reels into your categories. It's on the Standard and Pro plans.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <PlanButton plan="free" size="default" />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
