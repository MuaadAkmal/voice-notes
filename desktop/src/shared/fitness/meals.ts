import type { FoodItem, MealKind, MealRow } from './food';

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Meal estimates are on Standard and Pro (the plan last learned; null = never learned, as Free). */
export const canEstimate = (plan: string | null): boolean => plan === 'standard' || plan === 'pro';

/** The meal a time of day suggests: 4–11 breakfast, 11–16 lunch, 16–18 snack, 18–23 dinner, the small hours a snack. */
export function mealKindAt(ts: number): MealKind {
  const h = new Date(ts).getHours();
  if (h >= 4 && h < 11) return 'breakfast';
  if (h >= 11 && h < 16) return 'lunch';
  if (h >= 18 && h < 23) return 'dinner';
  return 'snack';
}

/** The item at a new measurement (grams, or ml for a drink), every number rescaled to one decimal. */
export function scaleItem(item: FoodItem, amount: number): FoodItem {
  const before = item.grams ?? item.ml;
  if (!before || amount <= 0) return item;
  const k = amount / before;
  const unit = item.grams !== undefined ? 'g' : 'ml';
  return {
    ...item,
    // "2 rotis ≈ 80 g" says the new measurement too.
    quantity: item.quantity.replace(new RegExp(`≈\\s*[\\d.]+\\s*${unit}\\b`), `≈ ${amount} ${unit}`),
    ...(item.grams !== undefined ? { grams: amount } : { ml: amount }),
    kcal: round1(item.kcal * k),
    protein: round1(item.protein * k),
    carbs: round1(item.carbs * k),
    fat: round1(item.fat * k),
  };
}

export type Totals = { kcal: number; protein: number; carbs: number; fat: number };

/** The day's totals from the meals that were estimated (pending and failed ones aren't counted yet). */
export function dayTotals(meals: MealRow[]): Totals {
  const t: Totals = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
  for (const m of meals) {
    if (m.status !== 'counted') continue;
    for (const i of m.items) {
      t.kcal += i.kcal;
      t.protein += i.protein;
      t.carbs += i.carbs;
      t.fat += i.fat;
    }
  }
  return { kcal: round1(t.kcal), protein: round1(t.protein), carbs: round1(t.carbs), fat: round1(t.fat) };
}
