import { expect, it } from 'vitest';
import { validFitnessFields, validFitnessRow } from '../../../src/shared/fitness/validate';

const ROTI = { name: 'roti', quantity: '2 rotis ≈ 80 g', grams: 80, kcal: 240, protein: 8, carbs: 40, fat: 4 };
const MEAL = { id: 'm', at: 1, kind: 'lunch', text: '2 rotis', status: 'counted', tries: 1, items: [ROTI], updatedAt: 1 };
const PROFILE = {
  sex: 'male', birthYear: 1996, heightCm: 175, activity: 2, goal: 'maintain', targetKg: null, paceKgPerWeek: 0, glassMl: 250, targets: { kcal: 2200 }, updatedAt: 1,
};

it('accepts well-formed rows of every kind', () => {
  expect(validFitnessRow('meal', MEAL)).toBe(true);
  expect(validFitnessRow('water', { id: 'w', at: 1, ml: 250, updatedAt: 1 })).toBe(true);
  expect(validFitnessRow('weight', { id: 'k', at: 1, kg: 70.5, updatedAt: 1 })).toBe(true);
  expect(validFitnessRow('fitness', PROFILE)).toBe(true);
});

it('refuses meals with a bad kind, status, text, items or numbers', () => {
  for (const bad of [
    { kind: null },
    { kind: 'brunch' },
    { status: 'done' },
    { text: null },
    { text: 'x'.repeat(1001) },
    { items: 'roti' },
    { items: [{ ...ROTI, kcal: 'lots' }] },
    { items: [{ ...ROTI, name: '' }] },
    { items: [{ ...ROTI, protein: -1 }] },
    { items: Array.from({ length: 31 }, () => ROTI) },
    { at: -1 },
    { tries: 1.5 },
  ]) expect(validFitnessRow('meal', { ...MEAL, ...bad }), JSON.stringify(bad)).toBe(false);
});

it('refuses water and weight out of range, and a malformed profile', () => {
  expect(validFitnessRow('water', { id: 'w', at: 1, ml: '250', updatedAt: 1 })).toBe(false);
  expect(validFitnessRow('water', { id: 'w', at: 1, ml: 50_000, updatedAt: 1 })).toBe(false);
  expect(validFitnessRow('weight', { id: 'k', at: 1, kg: 0, updatedAt: 1 })).toBe(false);
  for (const bad of [{ sex: 'x' }, { goal: null }, { activity: 7 }, { targets: null }, { targets: { kcal: 'a' } }, { heightCm: 20 }, { targetKg: 'x' }])
    expect(validFitnessRow('fitness', { ...PROFILE, ...bad }), JSON.stringify(bad)).toBe(false);
});

it('an update’s fields are checked one by one, and only fields an update may change', () => {
  expect(validFitnessFields({ kind: 'dinner', updatedAt: 2 })).toBe(true);
  expect(validFitnessFields({ items: [ROTI], status: 'counted', tries: 1 })).toBe(true);
  expect(validFitnessFields({ kind: null })).toBe(false);
  expect(validFitnessFields({ items: null })).toBe(false);
  expect(validFitnessFields({ id: 'other' })).toBe(false);
});
