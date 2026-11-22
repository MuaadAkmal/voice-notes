import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { NoteStore } from '../../../src/main/store/note-store';
import { applyPull } from '../../../src/main/sync/apply';
import type { ServerRow } from '../../../src/shared/sync/protocol';
import type { FitnessProfile } from '../../../src/shared/fitness/food';

let store: NoteStore;
let clock: number;
// Local times, so a meal's day is the user's own.
const at = (d: number, h: number) => new Date(2026, 10, d, h).getTime();
const ROTI = { name: 'roti', quantity: '2 rotis ≈ 80 g', grams: 80, kcal: 240, protein: 8, carbs: 40, fat: 4 };
const PROFILE: Omit<FitnessProfile, 'updatedAt'> = {
  sex: 'male', birthYear: 1996, heightCm: 175, activity: 2, goal: 'maintain', targetKg: null, paceKgPerWeek: 0, glassMl: 250, targets: {},
};

beforeEach(() => {
  clock = at(22, 12);
  store = NoteStore.open(fs.mkdtempSync(path.join(os.tmpdir(), 'vn-fitness-')), () => clock);
  store.sync.state.setEnabled(true);
});
afterEach(() => store.close());

const ops = () => store.sync.outbox.pending().map((e) => e.op.op);

it('meals: add, list by local day, edit and delete, each change queued for sync', () => {
  const lunch = store.fitness.addMeal({ at: at(22, 13), kind: 'lunch', text: '2 rotis', status: 'pending', tries: 0, items: [] });
  store.fitness.addMeal({ at: at(21, 23), kind: 'dinner', text: 'late dal', status: 'counted', tries: 1, items: [ROTI] });
  expect(store.fitness.meals('2026-11-22').map((m) => m.text)).toEqual(['2 rotis']);
  expect(store.fitness.meals('2026-11-21')[0].items).toEqual([ROTI]);
  clock += 1000;
  store.fitness.updateMeal(lunch.id, { status: 'counted', items: [ROTI] });
  expect(store.fitness.meals('2026-11-22')[0]).toMatchObject({ status: 'counted', items: [ROTI], updatedAt: clock });
  store.fitness.deleteMeal(lunch.id);
  expect(store.fitness.meals('2026-11-22')).toEqual([]);
  // The new meal's create, update and delete collapse to nothing (the server never heard of it); the other stays.
  expect(ops()).toEqual(['meal.create']);
});

it('pending meals are those not estimated yet, oldest first', () => {
  store.fitness.addMeal({ at: at(22, 9), kind: 'breakfast', text: 'eggs', status: 'pending', tries: 0, items: [] });
  store.fitness.addMeal({ at: at(22, 8), kind: 'breakfast', text: 'chai', status: 'pending', tries: 1, items: [] });
  store.fitness.addMeal({ at: at(22, 7), kind: 'breakfast', text: 'done', status: 'counted', tries: 1, items: [ROTI] });
  expect(store.fitness.pendingMeals().map((m) => m.text)).toEqual(['chai', 'eggs']);
});

it('water: glasses by day, the last one logged, and undo', () => {
  store.fitness.addWater(250, at(22, 9));
  const second = store.fitness.addWater(250, at(22, 11));
  store.fitness.addWater(500, at(21, 20));
  expect(store.fitness.water('2026-11-22').map((w) => w.ml)).toEqual([250, 250]);
  expect(store.fitness.lastWaterAt()).toBe(at(22, 11));
  store.fitness.deleteWater(second.id);
  expect(store.fitness.lastWaterAt()).toBe(at(22, 9));
  expect(ops()).toEqual(['water.create', 'water.create']);
});

it('weights: newest last, from a day on', () => {
  store.fitness.addWeight(71.2, at(20, 8));
  store.fitness.addWeight(70.8, at(22, 8));
  expect(store.fitness.weights().map((w) => w.kg)).toEqual([71.2, 70.8]);
  expect(store.fitness.weights('2026-11-21').map((w) => w.kg)).toEqual([70.8]);
});

it('the profile is one row, set and replaced', () => {
  expect(store.fitness.profile()).toBeNull();
  store.fitness.setProfile(PROFILE);
  clock += 1000;
  store.fitness.setProfile({ ...PROFILE, heightCm: 176 });
  expect(store.fitness.profile()).toEqual({ ...PROFILE, heightCm: 176, updatedAt: clock });
  // Both sets wait as one change: the latest profile.
  expect(store.sync.outbox.pending().map((e) => e.op)).toEqual([{ op: 'fitness.set', id: 'profile', row: { ...PROFILE, heightCm: 176, updatedAt: clock } }]);
});

it('pending meals are only the ones typed on this PC: another PC estimates its own', () => {
  store.fitness.addMeal({ at: at(22, 9), kind: 'breakfast', text: 'mine', status: 'pending', tries: 0, items: [] });
  const theirs = { id: 'theirs', at: at(22, 10), kind: 'breakfast', text: 'theirs', status: 'pending', tries: 0, items: [], updatedAt: 1 };
  applyPull(store, { cursor: 5, hasMore: false, prefs: [], rows: [{ entity: 'meal', id: 'theirs', version: 5, deleted: false, data: theirs } as ServerRow] }, () => {});
  expect(store.fitness.meals('2026-11-22').map((m) => m.text)).toEqual(['mine', 'theirs']);
  expect(store.fitness.pendingMeals().map((m) => m.text)).toEqual(['mine']);
});
