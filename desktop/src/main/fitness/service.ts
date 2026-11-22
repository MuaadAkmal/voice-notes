import type { FitnessDay, FitnessWeekDay } from '../../shared/channels';
import type { FitnessProfile, FoodItem, MealKind, MealRow } from '../../shared/fitness/food';
import { canEstimate, dayTotals, MEAL_HOURS, mealKindAt, scaleItem, splitDay } from '../../shared/fitness/meals';
import { effectiveTargets } from '../../shared/fitness/targets';
import { localDay } from '../../shared/sync-ops';
import { LimitReached, NeedsPaidPlan, NotAvailableYet } from '../commands/client';
import { AuthExpired, NotSignedIn, Offline } from '../sync/http-server';
import type { FitnessStore } from '../store/fitness-store';

const MAX_TRIES = 3;
const DAY_MS = 24 * 60 * 60_000;

type Deps = {
  store: FitnessStore;
  /** The `nutrition` route (Standard and Pro). */
  nutrition: (text: string) => Promise<{ items: FoodItem[] }>;
  /** The plan last learned from /usage (null: never), as auto-sort reads it. */
  plan: () => string | null;
  now: () => number;
  /** Fitness data changed here (the tab reloads). */
  changed: () => void;
  /** The server said the plan has no meal estimates (it lapsed): the saved plan is out of date. */
  onNeedsPaidPlan?: () => void;
};

/** Reasons that aren't the meal's fault: it stays pending and isn't counted as a try. */
const notATry = (e: unknown) =>
  e instanceof Offline || e instanceof NotSignedIn || e instanceof AuthExpired || e instanceof LimitReached || e instanceof NotAvailableYet;

/**
 * The Fitness tab's logic over its store: meals typed and estimated by the `nutrition` route (kept at once, so a
 * meal typed offline is never lost; estimated once, retried until it is or has failed 3 times), water, weights, the
 * profile, and a day's or week's view with the targets.
 */
export class FitnessService {
  private readonly estimating = new Map<string, Promise<MealRow>>();

  constructor(private readonly d: Deps) {}

  /** Keeps the meal, then estimates it. Free is refused before anything is kept. */
  async logMeal(text: string, at = this.d.now()): Promise<MealRow> {
    if (!canEstimate(this.d.plan())) throw new NeedsPaidPlan();
    const meal = this.d.store.addMeal({ at, kind: mealKindAt(at), text: text.trim(), status: 'pending', tries: 0, items: [] });
    this.d.changed();
    return this.estimate(meal.id);
  }

  /**
   * A whole day written as labelled lines: one meal per label, placed at that meal's usual hour today, all kept
   * at once, then estimated one after another.
   */
  async logDay(text: string): Promise<MealRow[]> {
    if (!canEstimate(this.d.plan())) throw new NeedsPaidPlan();
    const parts = splitDay(text);
    if (!parts.length) throw new Error('Write each meal on its own line, like "Breakfast: 2 eggs, oats"');
    const today = new Date(this.d.now());
    const kept = parts.map((p) => {
      const at = new Date(today.getFullYear(), today.getMonth(), today.getDate(), MEAL_HOURS[p.kind]).getTime();
      return this.d.store.addMeal({ at, kind: p.kind, text: p.text, status: 'pending', tries: 0, items: [] });
    });
    this.d.changed();
    const out: MealRow[] = [];
    for (const m of kept) out.push(await this.estimate(m.id));
    return out;
  }

  /** Every meal still waiting for its estimate (on sync, and when the tab opens). */
  async retryPending(): Promise<void> {
    if (!canEstimate(this.d.plan())) return;
    for (const m of this.d.store.pendingMeals()) await this.estimate(m.id);
  }

  /** Try again on a meal that failed. */
  async retry(id: string): Promise<MealRow> {
    if (!canEstimate(this.d.plan())) throw new NeedsPaidPlan();
    this.d.store.updateMeal(id, { status: 'pending', tries: 0 });
    return this.estimate(id);
  }

  /** One food entered by hand (any plan): a counted meal of its own. */
  addManual(item: FoodItem, at = this.d.now()): MealRow {
    const meal = this.d.store.addMeal({ at, kind: mealKindAt(at), text: item.name, status: 'counted', tries: 0, items: [item] });
    this.d.changed();
    return meal;
  }

  /** An item at a new measurement (grams, or ml for a drink); its numbers follow. */
  setItemAmount(mealId: string, index: number, amount: number): MealRow {
    const meal = this.mustGet(mealId);
    const items = meal.items.map((it, i) => (i === index ? scaleItem(it, amount) : it));
    return this.update(mealId, { items });
  }

  removeItem(mealId: string, index: number): MealRow {
    return this.update(mealId, { items: this.mustGet(mealId).items.filter((_, i) => i !== index) });
  }

  setMealKind(mealId: string, kind: MealKind): MealRow {
    return this.update(mealId, { kind });
  }

  deleteMeal(id: string): void {
    this.d.store.deleteMeal(id);
    this.d.changed();
  }

  /** A glass (the profile's size, else 250 ml) or the amount given. */
  addWater(ml?: number): void {
    this.d.store.addWater(ml ?? this.d.store.profile()?.glassMl ?? 250);
    this.d.changed();
  }

  deleteWater(id: string): void {
    this.d.store.deleteWater(id);
    this.d.changed();
  }

  addWeight(kg: number): void {
    this.d.store.addWeight(kg);
    this.d.changed();
  }

  deleteWeight(id: string): void {
    this.d.store.deleteWeight(id);
    this.d.changed();
  }

  profile(): FitnessProfile | null {
    return this.d.store.profile();
  }

  setProfile(p: Omit<FitnessProfile, 'updatedAt'>): FitnessProfile {
    const saved = this.d.store.setProfile(p);
    this.d.changed();
    return saved;
  }

  /** The latest weight logged, or null. */
  weightKg(): number | null {
    const all = this.d.store.weights();
    return all.length ? all[all.length - 1].kg : null;
  }

  /** Today's water so far, in ml. */
  todayWaterMl(): number {
    return this.d.store.water(localDay(this.d.now())).reduce((n, w) => n + w.ml, 0);
  }

  /** The targets for now (null without a profile or a weight). */
  targets(): ReturnType<typeof effectiveTargets> | null {
    const p = this.d.store.profile();
    const kg = this.weightKg();
    return p && kg !== null ? effectiveTargets(p, kg, new Date(this.d.now()).getFullYear()) : null;
  }

  day(day: string): FitnessDay {
    const meals = this.d.store.meals(day);
    const water = this.d.store.water(day);
    return {
      day,
      meals,
      water,
      waterMl: water.reduce((n, w) => n + w.ml, 0),
      totals: dayTotals(meals),
      targets: this.targets(),
      weightKg: this.weightKg(),
      profile: this.d.store.profile(),
      canEstimate: canEstimate(this.d.plan()),
    };
  }

  /** The 7 days ending on `endDay`: calories, protein and the weight logged that day (the last one). */
  week(endDay: string): FitnessWeekDay[] {
    const [y, m, d] = endDay.split('-').map(Number);
    const end = new Date(y, m - 1, d, 12).getTime();
    const weights = this.d.store.weights(localDay(end - 6 * DAY_MS));
    return Array.from({ length: 7 }, (_, i) => {
      const day = localDay(end - (6 - i) * DAY_MS);
      const t = dayTotals(this.d.store.meals(day));
      const kg = weights.filter((w) => localDay(w.at) === day).pop()?.kg ?? null;
      return { day, kcal: t.kcal, protein: t.protein, weightKg: kg };
    });
  }

  /** One estimate per meal at a time: a second ask while it runs gets the same answer. */
  private estimate(id: string): Promise<MealRow> {
    const running = this.estimating.get(id);
    if (running) return running;
    const job = this.runEstimate(id).finally(() => this.estimating.delete(id));
    this.estimating.set(id, job);
    return job;
  }

  private async runEstimate(id: string): Promise<MealRow> {
    const meal = this.mustGet(id);
    if (meal.status !== 'pending') return meal;
    let outcome: Partial<Omit<MealRow, 'id' | 'updatedAt'>> | null;
    try {
      const { items } = await this.d.nutrition(meal.text);
      outcome = { status: 'counted', tries: meal.tries + 1, items };
    } catch (e) {
      if (e instanceof NeedsPaidPlan) this.d.onNeedsPaidPlan?.();
      const tries = meal.tries + 1;
      outcome = e instanceof NeedsPaidPlan || notATry(e) ? null : { tries, status: tries >= MAX_TRIES ? 'failed' : 'pending' };
    }
    // Written only onto the meal as it was asked about: one edited or deleted meanwhile keeps the user's change.
    const now = this.d.store.meal(id);
    if (!now) return meal;
    if (!outcome || JSON.stringify(now) !== JSON.stringify(meal)) return now;
    return this.update(id, outcome);
  }

  private update(id: string, fields: Partial<Omit<MealRow, 'id' | 'updatedAt'>>): MealRow {
    const meal = this.d.store.updateMeal(id, fields);
    this.d.changed();
    return meal;
  }

  private mustGet(id: string): MealRow {
    const meal = this.d.store.meal(id);
    if (!meal) throw new Error('That meal is no longer here');
    return meal;
  }
}
