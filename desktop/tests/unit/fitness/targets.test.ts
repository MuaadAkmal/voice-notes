import { expect, it } from 'vitest';
import type { FitnessProfile, MealRow } from '../../../src/shared/fitness/food';
import { dayTotals, mealKindAt, scaleItem, splitDay } from '../../../src/shared/fitness/meals';
import { effectiveTargets, suggestTargets } from '../../../src/shared/fitness/targets';

const man: FitnessProfile = {
  sex: 'male', birthYear: 1996, heightCm: 175, activity: 2, goal: 'maintain', targetKg: null, paceKgPerWeek: 0, glassMl: 250, targets: {}, updatedAt: 0,
};

it('suggests calories from Mifflin–St Jeor and the activity factor', () => {
  // 10·70 + 6.25·175 − 5·30 + 5 = 1648.75; × 1.55 = 2555.6
  expect(suggestTargets(man, 70, 2026).kcal).toBe(2556);
});

it('losing or gaining shifts calories by pace × 7700 / 7, never below the floor', () => {
  expect(suggestTargets({ ...man, goal: 'lose', paceKgPerWeek: 0.5 }, 70, 2026).kcal).toBe(2006);
  expect(suggestTargets({ ...man, goal: 'gain', paceKgPerWeek: 0.25 }, 70, 2026).kcal).toBe(2831);
  const woman: FitnessProfile = { ...man, sex: 'female', birthYear: 2000, heightCm: 155, activity: 0, goal: 'lose', paceKgPerWeek: 1 };
  expect(suggestTargets(woman, 50, 2026).kcal).toBe(1200);
  expect(suggestTargets({ ...man, activity: 0, goal: 'lose', paceKgPerWeek: 1 }, 55, 2026).kcal).toBe(1500);
});

it('protein is 1.6 g/kg, 2.0 while losing; water is 35 ml/kg in 250 ml steps', () => {
  expect(suggestTargets(man, 70, 2026).protein).toBe(112);
  expect(suggestTargets({ ...man, goal: 'lose', paceKgPerWeek: 0.5 }, 70, 2026).protein).toBe(140);
  expect(suggestTargets(man, 70, 2026).waterMl).toBe(2500); // 2450 → 2500
  expect(suggestTargets(man, 64, 2026).waterMl).toBe(2250); // 2240 → 2250
});

it('the user’s own targets win over the suggestion', () => {
  expect(effectiveTargets({ ...man, targets: { kcal: 2200 } }, 70, 2026)).toEqual({ kcal: 2200, protein: 112, waterMl: 2500 });
});

it('guesses the meal from the time of day', () => {
  const at = (h: number) => new Date(2026, 10, 22, h, 30).getTime();
  expect([at(7), at(12), at(16), at(19), at(23), at(2)].map(mealKindAt)).toEqual(['breakfast', 'lunch', 'snack', 'dinner', 'snack', 'snack']);
});

it('a new measurement rescales every number, to one decimal', () => {
  const roti = { name: 'roti', quantity: '2 rotis ≈ 80 g', grams: 80, kcal: 240, protein: 8, carbs: 40, fat: 4 };
  expect(scaleItem(roti, 120)).toEqual({ ...roti, quantity: '2 rotis ≈ 120 g', grams: 120, kcal: 360, protein: 12, carbs: 60, fat: 6 });
  const chai = { name: 'chai', quantity: '1 cup', ml: 150, kcal: 90, protein: 3, carbs: 12, fat: 3 };
  expect(scaleItem(chai, 100)).toEqual({ ...chai, ml: 100, kcal: 60, protein: 2, carbs: 8, fat: 2 }); // no measurement in the words: left as is
  expect(scaleItem({ ...chai, quantity: '1 cup ≈ 150 ml' }, 200).quantity).toBe('1 cup ≈ 200 ml');
  expect(scaleItem({ ...roti, kcal: 233 }, 81).kcal).toBe(235.9);
});

it('a day’s totals count only meals that were estimated', () => {
  const meal = (status: MealRow['status'], kcal: number): MealRow => ({
    id: status, at: 0, kind: 'lunch', text: '', status, tries: 0, updatedAt: 0,
    items: [{ name: 'x', quantity: 'x', kcal, protein: 10, carbs: 20, fat: 5 }],
  });
  expect(dayTotals([meal('counted', 300), meal('pending', 999), meal('failed', 999), meal('counted', 200)])).toEqual({ kcal: 500, protein: 20, carbs: 40, fat: 10 });
});

it('splits a day written as labelled lines into meals', () => {
  expect(splitDay('Breakfast: 2 eggs, oats\nLunch - biryani\n  snacks: chai\nDinner:\n2 rotis\npaneer')).toEqual([
    { kind: 'breakfast', text: '2 eggs, oats' },
    { kind: 'lunch', text: 'biryani' },
    { kind: 'snack', text: 'chai' },
    { kind: 'dinner', text: '2 rotis, paneer' }, // lines under a label join it
  ]);
  // Lines before any label are a snack; empty labels and blank lines are dropped; one label twice makes two meals.
  expect(splitDay('banana\n\nLunch:\nLunch: rice\nlunch: dal')).toEqual([
    { kind: 'snack', text: 'banana' },
    { kind: 'lunch', text: 'rice' },
    { kind: 'lunch', text: 'dal' },
  ]);
  expect(splitDay('   ')).toEqual([]);
});
