import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { LimitReached, NeedsPaidPlan, NotAvailableYet } from '../../../src/main/commands/client';
import { FitnessService } from '../../../src/main/fitness/service';
import { NoteStore } from '../../../src/main/store/note-store';
import { Offline } from '../../../src/main/sync/http-server';
import type { FoodItem } from '../../../src/shared/fitness/food';

const NOON = new Date(2026, 10, 22, 12).getTime();
const DAY = '2026-11-22';
const ROTI: FoodItem = { name: 'roti', quantity: '2 rotis ≈ 80 g', grams: 80, kcal: 240, protein: 8, carbs: 40, fat: 4 };

let store: NoteStore;
let answer: () => Promise<{ items: FoodItem[] }>;
let calls: string[];
let plan: string | null;
let changes: number;
let refused: number;

beforeEach(() => {
  store = NoteStore.open(fs.mkdtempSync(path.join(os.tmpdir(), 'vn-fitsvc-')), () => NOON);
  store.sync.state.setEnabled(true);
  answer = async () => ({ items: [ROTI] });
  calls = [];
  plan = 'standard';
  changes = 0;
  refused = 0;
});
afterEach(() => store.close());

const make = () =>
  new FitnessService({
    store: store.fitness,
    nutrition: (text) => (calls.push(text), answer()),
    plan: () => plan,
    now: () => NOON,
    changed: () => void changes++,
    onNeedsPaidPlan: () => void refused++,
  });

it('logs a meal: kept at once, then estimated and counted', async () => {
  const meal = await make().logMeal('2 rotis');
  expect(meal).toMatchObject({ text: '2 rotis', kind: 'lunch', status: 'counted', items: [ROTI], tries: 1 });
  expect(make().day(DAY).totals).toEqual({ kcal: 240, protein: 8, carbs: 40, fat: 4 });
  expect(changes).toBeGreaterThanOrEqual(2);
});

it('Free: refused before anything is kept or sent', async () => {
  plan = 'free';
  await expect(make().logMeal('2 rotis')).rejects.toBeInstanceOf(NeedsPaidPlan);
  plan = null; // never learned: treated as Free
  await expect(make().logMeal('2 rotis')).rejects.toBeInstanceOf(NeedsPaidPlan);
  expect(calls).toEqual([]);
  expect(store.fitness.meals(DAY)).toEqual([]);
});

it('pending meals retry and count once', async () => {
  answer = async () => {
    throw new Offline();
  };
  const svc = make();
  const meal = await svc.logMeal('2 rotis');
  expect(meal).toMatchObject({ status: 'pending', tries: 0 }); // offline isn't a try
  answer = async () => ({ items: [ROTI] });
  await Promise.all([svc.retryPending(), svc.retryPending()]);
  expect(calls).toEqual(['2 rotis', '2 rotis']); // the first attempt, then one retry (the two retries share it)
  expect(store.fitness.meals(DAY)).toMatchObject([{ status: 'counted', items: [ROTI] }]);
  const ops = store.sync.outbox.pending().map((e) => e.op.op);
  expect(ops).toEqual(['meal.create', 'meal.update']); // the updates merged into one
});

it('a server failure is a try; three and the meal is failed; the daily limit keeps it pending', async () => {
  answer = async () => {
    throw new Error('The lists server had a problem');
  };
  const svc = make();
  await svc.logMeal('dal');
  await svc.retryPending();
  await svc.retryPending();
  expect(store.fitness.meals(DAY)[0]).toMatchObject({ status: 'failed', tries: 3 });
  await svc.retryPending();
  expect(calls).toHaveLength(3);
  answer = async () => {
    throw new LimitReached();
  };
  expect(await svc.logMeal('chai')).toMatchObject({ status: 'pending', tries: 0 });
});

it('Try again on a failed meal, a new measurement for an item, a manual item, and the meal kind', async () => {
  const svc = make();
  const meal = await svc.logMeal('2 rotis');
  svc.setItemAmount(meal.id, 0, 120);
  expect(store.fitness.meals(DAY)[0].items[0]).toMatchObject({ grams: 120, kcal: 360 });
  svc.setMealKind(meal.id, 'dinner');
  expect(store.fitness.meals(DAY)[0].kind).toBe('dinner');
  plan = 'free';
  const manual = svc.addManual({ name: 'apple', quantity: '1 apple ≈ 180 g', grams: 180, kcal: 95, protein: 0.5, carbs: 25, fat: 0.3 });
  expect(manual).toMatchObject({ text: 'apple', status: 'counted' });
  expect(svc.day(DAY).totals.kcal).toBe(455);
});

it('the day: meals, water, totals and the targets from the profile and the latest weight', async () => {
  const svc = make();
  expect(svc.day(DAY).targets).toBeNull(); // no profile yet
  svc.setProfile({ sex: 'male', birthYear: 1996, heightCm: 175, activity: 2, goal: 'maintain', targetKg: null, paceKgPerWeek: 0, glassMl: 250, targets: {} });
  svc.addWeight(70);
  svc.addWater();
  svc.addWater(500);
  const day = svc.day(DAY);
  expect(day.targets).toEqual({ kcal: 2556, protein: 112, waterMl: 2500 });
  expect(day.waterMl).toBe(750);
  expect(day.weightKg).toBe(70);
});

it('an estimate that lands after the meal was edited or deleted doesn’t overwrite it, and the next meal still goes', async () => {
  let release!: () => void;
  answer = () => new Promise((r) => (release = () => r({ items: [ROTI] })));
  const svc = make();
  const first = svc.logMeal('slow');
  await Promise.resolve();
  const meal = store.fitness.meals(DAY)[0];
  store.fitness.updateMeal(meal.id, { kind: 'dinner', text: 'changed my mind' }); // edited while it runs
  release();
  expect(await first).toMatchObject({ text: 'changed my mind', status: 'pending' });
  expect(store.fitness.meals(DAY)[0].items).toEqual([]);

  answer = () => new Promise((r) => (release = () => r({ items: [ROTI] })));
  const second = svc.logMeal('gone soon');
  await Promise.resolve();
  store.fitness.deleteMeal(store.fitness.meals(DAY).find((m) => m.text === 'gone soon')!.id);
  release();
  await expect(second).resolves.toBeDefined(); // no 'Meal not found'
});

it('the server saying the plan has no estimates (lapsed) is learned, and the meal waits without counting a try', async () => {
  answer = async () => {
    throw new NeedsPaidPlan();
  };
  const meal = await make().logMeal('dal');
  expect(meal).toMatchObject({ status: 'pending', tries: 0 });
  expect(refused).toBe(1);
});

it('a server that doesn’t have meal estimates yet (404) keeps the meal waiting without using up its tries', async () => {
  answer = async () => {
    throw new NotAvailableYet();
  };
  const svc = make();
  await svc.logMeal('dal');
  await svc.retryPending();
  await svc.retryPending();
  await svc.retryPending();
  expect(store.fitness.meals(DAY)[0]).toMatchObject({ status: 'pending', tries: 0 });
});

it('a whole day in one go: one meal per line at its meal’s time, each estimated', async () => {
  const meals = await make().logDay('Breakfast: 2 eggs, oats\nLunch - chicken biryani\ndinner: 2 rotis, paneer');
  expect(meals.map((m) => [m.kind, m.text, m.status, new Date(m.at).getHours()])).toEqual([
    ['breakfast', '2 eggs, oats', 'counted', 8],
    ['lunch', 'chicken biryani', 'counted', 13],
    ['dinner', '2 rotis, paneer', 'counted', 20],
  ]);
  expect(calls).toEqual(['2 eggs, oats', 'chicken biryani', '2 rotis, paneer']);
  expect(make().day(DAY).meals).toHaveLength(3);
});
