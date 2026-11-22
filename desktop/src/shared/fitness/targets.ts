import type { FitnessProfile } from './food';

/** Daily needs by activity level 0 (sedentary) … 4 (very active), times the resting rate. */
export const ACTIVITY_FACTORS = [1.2, 1.375, 1.55, 1.725, 1.9] as const;
const KCAL_PER_KG = 7700;
const FLOOR = { male: 1500, female: 1200 } as const;
const GLASS_STEP_ML = 250;

export type Targets = { kcal: number; protein: number; waterMl: number };

/**
 * What the profile suggests for a body weight of `kg` in `year`: Mifflin–St Jeor resting rate × activity, shifted
 * by the goal's pace (7700 kcal per kg over a week), never below the floor; protein 1.6 g/kg (2.0 while losing);
 * water 35 ml/kg in 250 ml steps.
 */
export function suggestTargets(p: FitnessProfile, kg: number, year: number): Targets {
  const age = year - p.birthYear;
  const bmr = 10 * kg + 6.25 * p.heightCm - 5 * age + (p.sex === 'male' ? 5 : -161);
  const pace = p.goal === 'maintain' ? 0 : (p.goal === 'lose' ? -1 : 1) * ((p.paceKgPerWeek * KCAL_PER_KG) / 7);
  const kcal = Math.max(FLOOR[p.sex], Math.round(bmr * ACTIVITY_FACTORS[p.activity] + pace));
  const protein = Math.round(kg * (p.goal === 'lose' ? 2.0 : 1.6));
  const waterMl = Math.round((kg * 35) / GLASS_STEP_ML) * GLASS_STEP_ML;
  return { kcal, protein, waterMl };
}

/** The suggestion with the user's own targets in its place where they set one. */
export function effectiveTargets(p: FitnessProfile, kg: number, year: number): Targets {
  return { ...suggestTargets(p, kg, year), ...p.targets };
}
