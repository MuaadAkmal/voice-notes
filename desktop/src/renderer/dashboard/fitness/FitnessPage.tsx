import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Droplet, Plus, Settings2, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import type { FitnessWeekDay, Settings } from '../../../shared/channels';
import { cleanIpcError } from '../../../shared/format';
import type { FoodItem } from '../../../shared/fitness/food';
import { PlanButton } from '../PlanCard';
import { useToast } from '../Toast';
import { MealList } from './MealList';
import { ProfileDialog, type ProfileDraft } from './ProfileDialog';
import { shiftDay, today, useFitness } from './useFitness';

const api = window.dashboardApi;
const INPUT =
  'h-9 rounded-md border border-input bg-transparent px-3 text-sm shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30';
const round = (n: number) => Math.round(n);

/** Water, calories and protein for a day, against targets from the profile; synced to the account's devices. */
export function FitnessPage() {
  const toast = useToast();
  const [day, setDay] = useState(today);
  const { data, week } = useFitness(day);
  const [editing, setEditing] = useState(false);
  const [explainPlan, setExplainPlan] = useState(false);
  const [settings, setSettings] = useState<Settings | null>(null);
  const asked = useRef(false);
  const fail = (e: unknown) => toast(cleanIpcError(e));

  useEffect(() => {
    const load = () => void api.getSettings().then(setSettings);
    load();
    return api.onSettingsChanged(load);
  }, []);
  // The first visit asks for the profile the targets come from.
  useEffect(() => {
    if (data && !data.profile && !asked.current) {
      asked.current = true;
      setEditing(true);
    }
  }, [data]);

  if (!data || !settings) return null;
  const isToday = day === today();
  const t = data.targets;
  const lastGlass = data.water[data.water.length - 1];

  const saveProfile = async ({ profile, weightKg }: ProfileDraft) => {
    try {
      await api.fitnessSetProfile(profile);
      if (weightKg !== data.weightKg) await api.fitnessAddWeight(weightKg);
    } catch (e) {
      fail(e);
      throw e;
    }
  };

  return (
    <div className="mx-auto max-w-3xl px-8 py-8">
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="font-display text-2xl font-semibold tracking-tight">Fitness</h1>
        <div className="ml-auto flex items-center gap-1">
          <Button size="icon" variant="ghost" aria-label="Previous day" onClick={() => setDay(shiftDay(day, -1))}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="min-w-28 text-center text-sm font-medium" data-testid="fitness-day">
            {isToday ? 'Today' : new Date(`${day}T12:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}
          </span>
          <Button size="icon" variant="ghost" aria-label="Next day" disabled={isToday} onClick={() => setDay(shiftDay(day, 1))}>
            <ChevronRight className="h-4 w-4" />
          </Button>
          <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
            <Settings2 className="h-4 w-4" />
            Profile & targets
          </Button>
        </div>
      </header>

      <section className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="fitness-summary">
        <Meter label="Calories" value={data.totals.kcal} target={t?.kcal} unit="kcal" estimate />
        <Meter label="Protein" value={data.totals.protein} target={t?.protein} unit="g" estimate overIsGood />
        <Meter label="Carbs" value={data.totals.carbs} unit="g" estimate />
        <Meter label="Fat" value={data.totals.fat} unit="g" estimate />
      </section>

      <section className="mt-3 flex flex-wrap items-center gap-3 rounded-xl border bg-card p-4" data-testid="water-card">
        <Droplet className="h-5 w-5 text-primary" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium tabular-nums" data-testid="water-total">
            {+(data.waterMl / 1000).toFixed(2)} L{t ? ` / ${+(t.waterMl / 1000).toFixed(2)} L` : ''}
          </p>
          <Bar value={data.waterMl} target={t?.waterMl} overIsGood />
        </div>
        <Button size="sm" onClick={() => api.fitnessAddWater().catch(fail)} disabled={!isToday}>
          <Plus className="h-4 w-4" />
          Glass
        </Button>
        {lastGlass && (
          <Button size="sm" variant="ghost" aria-label="Undo last glass" onClick={() => api.fitnessDeleteWater(lastGlass.id).catch(fail)}>
            <Undo2 className="h-4 w-4" />
          </Button>
        )}
        <label className="flex w-full items-center gap-2 text-xs text-muted-foreground sm:w-auto">
          <Switch
            aria-label="Water reminders"
            checked={settings.fitnessWater.on}
            onCheckedChange={(on) => api.setSettings({ fitnessWater: { ...settings.fitnessWater, on } }).then(setSettings).catch(fail)}
          />
          Remind me every
          <select
            aria-label="Reminder interval"
            value={settings.fitnessWater.everyMin}
            onChange={(e) => api.setSettings({ fitnessWater: { ...settings.fitnessWater, everyMin: Number(e.target.value) } }).then(setSettings).catch(fail)}
            className="h-6 rounded border border-input bg-transparent px-1 dark:bg-input/30"
          >
            {[30, 45, 60, 90, 120, 180].map((m) => (
              <option key={m} value={m}>
                {m < 60 ? `${m} min` : `${m / 60} h`}
              </option>
            ))}
          </select>
        </label>
      </section>

      {isToday && (
        <FoodBox
          canEstimate={data.canEstimate}
          onLog={async (text, wholeDay) => {
            if (!data.canEstimate) return setExplainPlan(true);
            if (wholeDay) await api.fitnessLogDay(text);
            else await api.fitnessLogMeal(text);
          }}
          onManual={(item) => api.fitnessAddManual(item).then(() => undefined)}
          fail={fail}
        />
      )}

      <section className="mt-4">
        <MealList
          meals={data.meals}
          canEstimate={data.canEstimate}
          onExplainPlan={() => setExplainPlan(true)}
          onAmount={(m, i, a) => void api.fitnessItemAmount(m.id, i, a).catch(fail)}
          onRemoveItem={(m, i) => void api.fitnessRemoveItem(m.id, i).catch(fail)}
          onKind={(m, k) => void api.fitnessMealKind(m.id, k).catch(fail)}
          onDelete={(m) => void api.fitnessDeleteMeal(m.id).catch(fail)}
          onRetry={(m) => (data.canEstimate ? void api.fitnessRetryMeal(m.id).catch(fail) : setExplainPlan(true))}
        />
      </section>

      <WeekStrip week={week} kcalTarget={t?.kcal} weightKg={data.weightKg} onWeight={(kg) => api.fitnessAddWeight(kg).catch(fail)} />

      <ProfileDialog open={editing} initial={data.profile} weightKg={data.weightKg} onSave={saveProfile} onClose={() => setEditing(false)} />
      <Dialog open={explainPlan} onOpenChange={(o) => !o && setExplainPlan(false)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Meal estimates</DialogTitle>
            <DialogDescription>
              Typing what you ate and getting calories and protein for it is on the Standard and Pro plans. You can still add foods by hand.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <PlanButton plan="free" size="default" />
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Meter({
  label,
  value,
  target,
  unit,
  estimate,
  overIsGood,
}: {
  label: string;
  value: number;
  target?: number;
  unit: string;
  estimate?: boolean;
  /** Past the target is a win (protein, water), not too much (calories). */
  overIsGood?: boolean;
}) {
  return (
    <div className="rounded-xl border bg-card p-3" data-testid={`meter-${label.toLowerCase()}`}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-lg font-semibold tabular-nums">
        {estimate && value > 0 ? '≈ ' : ''}
        {round(value)}
        <span className="text-xs font-normal text-muted-foreground">
          {target ? ` / ${round(target)}` : ''} {unit}
        </span>
      </p>
      {target !== undefined && <Bar value={value} target={target} overIsGood={overIsGood} />}
    </div>
  );
}

/** Progress to a target: past it is green when that's a win (protein, water), red when it's too much (calories). */
export function Bar({ value, target, overIsGood }: { value: number; target?: number; overIsGood?: boolean }) {
  if (!target) return null;
  const pct = Math.min(100, (value / target) * 100);
  const tone = overIsGood ? (value >= target ? 'bg-success' : 'bg-primary') : value > target ? 'bg-destructive' : 'bg-primary';
  return (
    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted" data-tone={tone.slice(3)}>
      <div className={`h-full rounded-full ${tone}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

function FoodBox({
  canEstimate,
  onLog,
  onManual,
  fail,
}: {
  canEstimate: boolean;
  /** wholeDay: the text is the day as labelled lines, one meal each. */
  onLog: (text: string, wholeDay: boolean) => Promise<void>;
  onManual: (item: FoodItem) => Promise<void>;
  fail: (e: unknown) => void;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [wholeDay, setWholeDay] = useState(false);
  const [manual, setManual] = useState(!canEstimate);
  const [m, setM] = useState({ name: '', grams: '', kcal: '', protein: '' });

  const log = async () => {
    const entry = text.trim();
    if (!entry || busy) return;
    setBusy(true);
    try {
      await onLog(entry, wholeDay);
      setText((cur) => (cur.trim() === entry ? '' : cur));
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const addManual = async () => {
    const grams = Number(m.grams);
    const kcal = Number(m.kcal);
    const protein = Number(m.protein || 0);
    if (!m.name.trim() || !(kcal >= 0) || m.kcal.trim() === '') return;
    const amount = grams > 0 ? { grams } : {};
    try {
      await onManual({ name: m.name.trim(), quantity: grams > 0 ? `${grams} g` : m.name.trim(), ...amount, kcal, protein, carbs: 0, fat: 0 });
      setM({ name: '', grams: '', kcal: '', protein: '' });
    } catch (e) {
      fail(e);
    }
  };

  return (
    <section className="mt-6">
      {wholeDay ? (
        <div className="flex flex-col gap-2">
          <textarea
            aria-label="The whole day's meals"
            className={`${INPUT} h-auto min-h-32 w-full py-2`}
            placeholder={'Breakfast: 2 eggs, 100 g oats with 400 ml milk\nLunch: 600 g chicken biryani\nSnack: 1 banana, 1 carrot\nDinner: 1 chicken roll, about 15 cm'}
            value={text}
            readOnly={busy}
            maxLength={4000}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                void log();
              }
            }}
          />
          <Button size="sm" className="self-end" disabled={busy || !text.trim()} onClick={() => void log()}>
            Add the day
          </Button>
        </div>
      ) : (
        <input
          aria-label="What did you eat"
          className={`${INPUT} w-full`}
          placeholder="What did you eat? e.g. 2 rotis, a bowl of dal, 150 g paneer"
          value={text}
          readOnly={busy}
          maxLength={1000}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void log();
            }
          }}
        />
      )}
      <div className="mt-2 flex items-center gap-3 text-xs text-muted-foreground">
        <span>
          {!canEstimate
            ? 'Meal estimates are on Standard and Pro.'
            : wholeDay
              ? 'One line per meal, starting Breakfast:, Lunch:, Snack: or Dinner:. Ctrl+Enter adds it.'
              : 'Say amounts when you know them; anything else is a standard portion.'}
        </span>
        <button type="button" className="ml-auto underline-offset-2 hover:underline" onClick={() => setWholeDay((x) => !x)}>
          {wholeDay ? 'One meal' : 'Whole day'}
        </button>
        <button type="button" className="underline-offset-2 hover:underline" onClick={() => setManual((x) => !x)}>
          {manual ? 'Hide add by hand' : 'Add by hand'}
        </button>
      </div>
      {manual && (
        <form
          className="mt-2 flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void addManual();
          }}
        >
          <input aria-label="Food" className={`${INPUT} min-w-40 flex-1`} placeholder="Food" value={m.name} onChange={(e) => setM({ ...m, name: e.target.value })} />
          <input aria-label="Grams" className={`${INPUT} w-20`} placeholder="g" inputMode="decimal" value={m.grams} onChange={(e) => setM({ ...m, grams: e.target.value })} />
          <input aria-label="Calories" className={`${INPUT} w-24`} placeholder="kcal" inputMode="decimal" value={m.kcal} onChange={(e) => setM({ ...m, kcal: e.target.value })} />
          <input aria-label="Protein" className={`${INPUT} w-24`} placeholder="protein g" inputMode="decimal" value={m.protein} onChange={(e) => setM({ ...m, protein: e.target.value })} />
          <Button type="submit" size="sm" variant="outline">
            Add
          </Button>
        </form>
      )}
    </section>
  );
}

function WeekStrip({
  week,
  kcalTarget,
  weightKg,
  onWeight,
}: {
  week: FitnessWeekDay[];
  kcalTarget?: number;
  weightKg: number | null;
  onWeight: (kg: number) => void;
}) {
  const [kg, setKg] = useState('');
  if (week.length === 0) return null;
  const top = Math.max(kcalTarget ?? 0, ...week.map((d) => d.kcal), 1);
  return (
    <section className="mt-8" data-testid="week-strip">
      <h2 className="text-sm font-medium">This week</h2>
      <div className="mt-3 grid grid-cols-7 gap-2">
        {week.map((d) => (
          <div key={d.day} className="flex flex-col items-center gap-1 text-[11px] text-muted-foreground">
            <div className="flex h-20 w-full items-end rounded-md bg-muted/50">
              <div className="w-full rounded-md bg-primary/70" style={{ height: `${(d.kcal / top) * 100}%` }} title={`≈ ${round(d.kcal)} kcal`} />
            </div>
            <span className="tabular-nums">{d.kcal ? round(d.kcal) : '–'}</span>
            <span className="tabular-nums">{d.protein ? `${round(d.protein)} g` : ''}</span>
            <span className="tabular-nums">{d.weightKg !== null ? `${d.weightKg} kg` : ''}</span>
            <span className="font-medium text-foreground">{new Date(`${d.day}T12:00`).toLocaleDateString(undefined, { weekday: 'narrow' })}</span>
          </div>
        ))}
      </div>
      <form
        className="mt-3 flex items-center gap-2 text-xs text-muted-foreground"
        onSubmit={(e) => {
          e.preventDefault();
          const n = Number(kg);
          if (n >= 20 && n <= 400) {
            onWeight(n);
            setKg('');
          }
        }}
      >
        {weightKg !== null && <span>Latest weight: {weightKg} kg</span>}
        <input aria-label="Today's weight" inputMode="decimal" placeholder="kg" value={kg} onChange={(e) => setKg(e.target.value)} className="ml-auto h-7 w-20 rounded-md border border-input bg-transparent px-2 dark:bg-input/30" />
        <Button type="submit" size="sm" variant="outline" className="h-7">
          Log weight
        </Button>
      </form>
    </section>
  );
}
