import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { Activity, FitnessProfile } from '../../../shared/fitness/food';

export type ProfileDraft = { profile: Omit<FitnessProfile, 'updatedAt'>; weightKg: number };

const INPUT =
  'h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30';
const ACTIVITY: [Activity, string][] = [
  [0, 'Mostly sitting'],
  [1, 'Light: walks, 1–3 workouts a week'],
  [2, 'Moderate: 3–5 workouts a week'],
  [3, 'Active: 6–7 workouts a week'],
  [4, 'Very active: hard training or a physical job'],
];
const num = (s: string) => (s.trim() === '' ? NaN : Number(s));

/** Asked on the first visit; later from Profile & targets. Weight is logged as today's when it changed. */
export function ProfileDialog({
  open,
  initial,
  weightKg,
  onSave,
  onClose,
}: {
  open: boolean;
  initial: FitnessProfile | null;
  weightKg: number | null;
  onSave: (d: ProfileDraft) => Promise<void>;
  onClose: () => void;
}) {
  const [f, setF] = useState(() => toForm(initial, weightKg));
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) setF(toForm(initial, weightKg));
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF((x) => ({ ...x, [k]: e.target.value }));
  const year = new Date().getFullYear();
  const valid =
    num(f.birthYear) >= 1900 && num(f.birthYear) <= year - 10 && num(f.heightCm) >= 100 && num(f.heightCm) <= 250 &&
    num(f.weightKg) >= 20 && num(f.weightKg) <= 400 && (f.goal === 'maintain' || (num(f.pace) > 0 && num(f.pace) <= 1));

  const save = async () => {
    if (!valid || busy) return;
    setBusy(true);
    const own = (s: string) => (s.trim() ? Math.round(Number(s)) : undefined);
    try {
      await onSave({
        weightKg: num(f.weightKg),
        profile: {
          sex: f.sex as FitnessProfile['sex'],
          birthYear: num(f.birthYear),
          heightCm: num(f.heightCm),
          activity: Number(f.activity) as Activity,
          goal: f.goal as FitnessProfile['goal'],
          targetKg: f.targetKg.trim() ? num(f.targetKg) : null,
          paceKgPerWeek: f.goal === 'maintain' ? 0 : num(f.pace),
          glassMl: Math.round(num(f.glassMl) || 250),
          targets: Object.fromEntries(
            Object.entries({ kcal: own(f.kcal), protein: own(f.protein), waterMl: own(f.waterMl) }).filter(([, v]) => v !== undefined),
          ),
        },
      });
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Profile & targets</DialogTitle>
          <DialogDescription>Used to suggest your daily calories, protein and water. Leave a target empty to use the suggestion.</DialogDescription>
        </DialogHeader>
        <form
          className="grid grid-cols-2 gap-3 text-sm"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <Field label="Sex">
            <select aria-label="Sex" className={INPUT} value={f.sex} onChange={set('sex')}>
              <option value="male">Male</option>
              <option value="female">Female</option>
            </select>
          </Field>
          <Field label="Birth year">
            <input aria-label="Birth year" className={INPUT} inputMode="numeric" value={f.birthYear} onChange={set('birthYear')} />
          </Field>
          <Field label="Height (cm)">
            <input aria-label="Height (cm)" className={INPUT} inputMode="decimal" value={f.heightCm} onChange={set('heightCm')} />
          </Field>
          <Field label="Weight (kg)">
            <input aria-label="Weight (kg)" className={INPUT} inputMode="decimal" value={f.weightKg} onChange={set('weightKg')} />
          </Field>
          <Field label="Activity" wide>
            <select aria-label="Activity" className={INPUT} value={f.activity} onChange={set('activity')}>
              {ACTIVITY.map(([v, t]) => (
                <option key={v} value={v}>
                  {t}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Goal">
            <select aria-label="Goal" className={INPUT} value={f.goal} onChange={set('goal')}>
              <option value="lose">Lose weight</option>
              <option value="maintain">Keep my weight</option>
              <option value="gain">Gain weight</option>
            </select>
          </Field>
          {f.goal !== 'maintain' ? (
            <Field label="Pace (kg a week)">
              <select aria-label="Pace" className={INPUT} value={f.pace} onChange={set('pace')}>
                {['0.25', '0.5', '0.75', '1'].map((p) => (
                  <option key={p} value={p}>
                    {p} kg
                  </option>
                ))}
              </select>
            </Field>
          ) : (
            <Field label="Glass size (ml)">
              <input aria-label="Glass size (ml)" className={INPUT} inputMode="numeric" value={f.glassMl} onChange={set('glassMl')} />
            </Field>
          )}
          {f.goal !== 'maintain' && (
            <Field label="Target weight (kg, optional)" wide>
              <input aria-label="Target weight" className={INPUT} inputMode="decimal" value={f.targetKg} onChange={set('targetKg')} />
            </Field>
          )}
          <p className="col-span-2 mt-1 text-xs font-medium text-muted-foreground">Your own targets (optional)</p>
          <Field label="Calories">
            <input aria-label="Own calories" className={INPUT} inputMode="numeric" placeholder="suggested" value={f.kcal} onChange={set('kcal')} />
          </Field>
          <Field label="Protein (g)">
            <input aria-label="Own protein" className={INPUT} inputMode="numeric" placeholder="suggested" value={f.protein} onChange={set('protein')} />
          </Field>
          <DialogFooter className="col-span-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!valid || busy}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Field({ label, wide, children }: { label: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <label className={`flex flex-col gap-1.5 ${wide ? 'col-span-2' : ''}`}>
      <span className="text-xs text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

function toForm(p: FitnessProfile | null, kg: number | null) {
  return {
    sex: p?.sex ?? 'male',
    birthYear: p ? String(p.birthYear) : '',
    heightCm: p ? String(p.heightCm) : '',
    weightKg: kg !== null ? String(kg) : '',
    activity: String(p?.activity ?? 1),
    goal: p?.goal ?? 'maintain',
    pace: String(p?.paceKgPerWeek || 0.5),
    targetKg: p?.targetKg != null ? String(p.targetKg) : '',
    glassMl: String(p?.glassMl ?? 250),
    kcal: p?.targets.kcal ? String(p.targets.kcal) : '',
    protein: p?.targets.protein ? String(p.targets.protein) : '',
    waterMl: p?.targets.waterMl ? String(p.targets.waterMl) : '',
  };
}
