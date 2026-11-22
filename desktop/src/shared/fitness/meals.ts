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

/** When a meal of each kind is placed when a whole day is logged at once (local hour). */
export const MEAL_HOURS: Record<MealKind, number> = { breakfast: 8, lunch: 13, snack: 17, dinner: 20 };

const LABEL = /^\s*(breakfast|lunch|dinner|snacks?)\s*[:\-–—]\s*(.*)$/i;

/**
 * A whole day written as labelled lines ("Breakfast: 2 eggs, oats", "Lunch - biryani") as one meal per label. Lines
 * under a label join it; lines before any label are a snack; a label with nothing after it is dropped.
 */
export function splitDay(text: string): { kind: MealKind; text: string }[] {
  const meals: { kind: MealKind; parts: string[] }[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = LABEL.exec(line);
    if (m) {
      const word = m[1].toLowerCase();
      meals.push({ kind: (word.startsWith('snack') ? 'snack' : word) as MealKind, parts: m[2].trim() ? [m[2].trim()] : [] });
    } else if (meals.length) meals[meals.length - 1].parts.push(line);
    else meals.push({ kind: 'snack', parts: [line] });
  }
  return meals.filter((m) => m.parts.length).map((m) => ({ kind: m.kind, text: m.parts.join(', ') }));
}
