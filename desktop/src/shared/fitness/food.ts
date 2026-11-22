// The Fitness tab's records as they sync (rows `meal`, `water`, `weight`, `fitness`) and as the `nutrition` route
// answers (`FoodItem`). No imports: the commands function's generated copy carries only this file.

/** One food in a meal: what was said ("2 rotis"), its measurement, and the estimate for that amount. */
export type FoodItem = {
  name: string;
  quantity: string;
  grams?: number;
  ml?: number;
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
};

export type MealKind = 'breakfast' | 'lunch' | 'dinner' | 'snack';
/** pending: not estimated yet (offline, the route failed); failed: given up after 3 tries; counted: has items. */
export type MealStatus = 'pending' | 'counted' | 'failed';

export type MealRow = { id: string; at: number; kind: MealKind; text: string; status: MealStatus; tries: number; items: FoodItem[]; updatedAt: number };
export type WaterRow = { id: string; at: number; ml: number; updatedAt: number };
export type WeightRow = { id: string; at: number; kg: number; updatedAt: number };

/** 0 sedentary … 4 very active (the activity factors in targets.ts). */
export type Activity = 0 | 1 | 2 | 3 | 4;
export type FitnessProfile = {
  sex: 'male' | 'female';
  birthYear: number;
  heightCm: number;
  activity: Activity;
  goal: 'lose' | 'maintain' | 'gain';
  targetKg: number | null;
  paceKgPerWeek: number;
  glassMl: number;
  /** The user's own targets; absent = the suggested one. */
  targets: { kcal?: number; protein?: number; waterMl?: number };
  updatedAt: number;
};

/** The profile's row id: one per account. */
export const PROFILE_ID = 'profile';
