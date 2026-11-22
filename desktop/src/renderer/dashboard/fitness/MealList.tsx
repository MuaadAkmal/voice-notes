import { useState } from 'react';
import { Loader2, RotateCw, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { FoodItem, MealKind, MealRow } from '../../../shared/fitness/food';

const KINDS: MealKind[] = ['breakfast', 'lunch', 'snack', 'dinner'];
const LABEL: Record<MealKind, string> = { breakfast: 'Breakfast', lunch: 'Lunch', snack: 'Snack', dinner: 'Dinner' };
const round = (n: number) => Math.round(n);

type Actions = {
  /** Standard or Pro: a pending meal is being estimated; else it waits for a plan (or entry by hand). */
  canEstimate: boolean;
  onExplainPlan: () => void;
  onAmount: (meal: MealRow, index: number, amount: number) => void;
  onRemoveItem: (meal: MealRow, index: number) => void;
  onKind: (meal: MealRow, kind: MealKind) => void;
  onDelete: (meal: MealRow) => void;
  onRetry: (meal: MealRow) => void;
};

/** The day's meals by kind; each shows what was typed and its measured items, every number an estimate. */
export function MealList({ meals, ...actions }: { meals: MealRow[] } & Actions) {
  if (meals.length === 0) return <p className="py-6 text-center text-sm text-muted-foreground">Nothing logged yet.</p>;
  const sorted = [...meals].sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || a.at - b.at);
  return (
    <ul className="flex flex-col gap-3" data-testid="meal-list">
      {sorted.map((m) => (
        <Meal key={m.id} meal={m} {...actions} />
      ))}
    </ul>
  );
}

function Meal({ meal, canEstimate, onExplainPlan, onAmount, onRemoveItem, onKind, onDelete, onRetry }: { meal: MealRow } & Actions) {
  const kcal = meal.items.reduce((n, i) => n + i.kcal, 0);
  return (
    <li className="rounded-xl border bg-card p-3" data-testid="meal">
      <div className="flex items-center gap-2">
        <select
          aria-label="Meal"
          value={meal.kind}
          onChange={(e) => onKind(meal, e.target.value as MealKind)}
          className="h-7 rounded-md border border-input bg-transparent px-1.5 text-xs dark:bg-input/30"
        >
          {KINDS.map((k) => (
            <option key={k} value={k}>
              {LABEL[k]}
            </option>
          ))}
        </select>
        <span className="min-w-0 flex-1 truncate text-sm" title={meal.text}>
          {meal.text}
        </span>
        {meal.status === 'counted' && <span className="text-sm font-medium tabular-nums">≈ {round(kcal)} kcal</span>}
        <button type="button" aria-label="Delete meal" title="Delete" onClick={() => onDelete(meal)} className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground">
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
      {meal.status === 'pending' && !canEstimate && (
        <p className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
          Not estimated: meal estimates are on Standard and Pro.
          <Button size="sm" variant="outline" className="h-6 px-2 text-xs" onClick={onExplainPlan}>
            Plans
          </Button>
        </p>
      )}
      {meal.status === 'pending' && canEstimate && (
        <p className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          Estimating… (kept, and counted once it's estimated)
        </p>
      )}
      {meal.status === 'failed' && (
        <p className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
          Couldn't estimate this meal.
          <Button size="sm" variant="outline" className="h-6 px-2 text-xs" onClick={() => onRetry(meal)}>
            <RotateCw className="h-3 w-3" />
            Try again
          </Button>
        </p>
      )}
      {meal.status === 'counted' && meal.items.length === 0 && <p className="mt-2 text-xs text-muted-foreground">Nothing to count in that.</p>}
      {meal.items.length > 0 && (
        <table className="mt-2 w-full text-xs">
          <tbody>
            {meal.items.map((item, i) => (
              <ItemRow key={i} item={item} onAmount={(a) => onAmount(meal, i, a)} onRemove={() => onRemoveItem(meal, i)} />
            ))}
          </tbody>
        </table>
      )}
    </li>
  );
}

function ItemRow({ item, onAmount, onRemove }: { item: FoodItem; onAmount: (amount: number) => void; onRemove: () => void }) {
  const amount = item.grams ?? item.ml;
  const unit = item.grams !== undefined ? 'g' : 'ml';
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    const n = Number(draft);
    if (draft !== null && n > 0 && n <= 5000 && n !== amount) onAmount(n);
    setDraft(null);
  };
  return (
    <tr className="border-t border-border/50" data-testid="food-item">
      <td className="py-1 pr-2">
        <span className="font-medium">{item.name}</span>
        <span className="block text-muted-foreground">{item.quantity}</span>
      </td>
      <td className="w-24 py-1 pr-2">
        {amount !== undefined && (
          <label className="flex items-center gap-1">
            <input
              aria-label={`${item.name} amount`}
              inputMode="decimal"
              value={draft ?? String(amount)}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commit}
              onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
              className="h-6 w-14 rounded border border-input bg-transparent px-1 text-right tabular-nums dark:bg-input/30"
            />
            <span className="text-muted-foreground">{unit}</span>
          </label>
        )}
      </td>
      <td className="py-1 pr-2 text-right tabular-nums">≈ {round(item.kcal)} kcal</td>
      <td className="py-1 pr-2 text-right tabular-nums text-muted-foreground">{round(item.protein)} g protein</td>
      <td className="w-6 py-1 text-right">
        <button type="button" aria-label={`Remove ${item.name}`} onClick={onRemove} className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground">
          <X className="h-3.5 w-3.5" />
        </button>
      </td>
    </tr>
  );
}
