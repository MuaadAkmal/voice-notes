import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { type FitnessProfile, type FoodItem, type MealRow, PROFILE_ID, type WaterRow, type WeightRow } from '../../shared/fitness/food';
import type { Outbox } from '../sync/outbox';

type MealRecord = { id: string; at: number; kind: MealRow['kind']; text: string; status: MealRow['status']; tries: number; items: string; updated_at: number };

const toMeal = (r: MealRecord): MealRow => ({
  id: r.id,
  at: r.at,
  kind: r.kind,
  text: r.text,
  status: r.status,
  tries: r.tries,
  items: JSON.parse(r.items) as FoodItem[],
  updatedAt: r.updated_at,
});

/** [start, end) of a local day 'YYYY-MM-DD', in ms. */
export function dayRange(day: string): [number, number] {
  const [y, m, d] = day.split('-').map(Number);
  return [new Date(y, m - 1, d).getTime(), new Date(y, m - 1, d + 1).getTime()];
}

/**
 * The Fitness tab's records: meals, water, weights and the one profile. Shares NoteStore's connection; every
 * change is recorded in the outbox in its own transaction (synced to the account's other devices). Deletes are
 * tombstones, as for pages.
 */
export class FitnessStore {
  constructor(
    private readonly sqlite: Database.Database,
    private readonly now: () => number,
    private readonly outbox: Outbox,
    private readonly newId: () => string = randomUUID,
  ) {}

  meals(day: string): MealRow[] {
    const [from, to] = dayRange(day);
    const rows = this.sqlite
      .prepare('SELECT * FROM fitness_meals WHERE deleted_at IS NULL AND at >= ? AND at < ? ORDER BY at, id')
      .all(from, to) as MealRecord[];
    return rows.map(toMeal);
  }

  meal(id: string): MealRow | undefined {
    const row = this.sqlite.prepare('SELECT * FROM fitness_meals WHERE id = ? AND deleted_at IS NULL').get(id) as MealRecord | undefined;
    return row && toMeal(row);
  }

  /** Meals typed on this PC and not estimated yet, oldest first (another PC estimates its own). */
  pendingMeals(): MealRow[] {
    const rows = this.sqlite
      .prepare("SELECT * FROM fitness_meals WHERE deleted_at IS NULL AND status = 'pending' AND mine = 1 ORDER BY at, id")
      .all() as MealRecord[];
    return rows.map(toMeal);
  }

  addMeal(m: Omit<MealRow, 'id' | 'updatedAt'>): MealRow {
    const row: MealRow = { ...m, id: this.newId(), updatedAt: this.now() };
    this.sqlite.transaction(() => {
      this.sqlite
        .prepare('INSERT INTO fitness_meals (id, at, kind, text, status, tries, items, updated_at, mine) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)')
        .run(row.id, row.at, row.kind, row.text, row.status, row.tries, JSON.stringify(row.items), row.updatedAt);
      this.outbox.record({ op: 'meal.create', id: row.id, row }, 0);
    })();
    return row;
  }

  updateMeal(id: string, fields: Partial<Omit<MealRow, 'id' | 'updatedAt'>>): MealRow {
    return this.sqlite.transaction(() => {
      const before = this.meal(id);
      if (!before) throw new Error('Meal not found');
      const after: MealRow = { ...before, ...fields, updatedAt: this.now() };
      this.sqlite
        .prepare('UPDATE fitness_meals SET at = ?, kind = ?, text = ?, status = ?, tries = ?, items = ?, updated_at = ? WHERE id = ?')
        .run(after.at, after.kind, after.text, after.status, after.tries, JSON.stringify(after.items), after.updatedAt, id);
      this.outbox.record({ op: 'meal.update', id, fields: { ...fields, updatedAt: after.updatedAt } }, this.outbox.rowVersion('meal', id));
      return after;
    })();
  }

  deleteMeal(id: string): void {
    this.tombstone('fitness_meals', 'meal', id);
  }

  water(day: string): WaterRow[] {
    const [from, to] = dayRange(day);
    const rows = this.sqlite
      .prepare('SELECT id, at, ml, updated_at FROM fitness_water WHERE deleted_at IS NULL AND at >= ? AND at < ? ORDER BY at, id')
      .all(from, to) as { id: string; at: number; ml: number; updated_at: number }[];
    return rows.map((r) => ({ id: r.id, at: r.at, ml: r.ml, updatedAt: r.updated_at }));
  }

  /** When the last glass was logged, on any device (water reminders count from it). */
  lastWaterAt(): number | null {
    const row = this.sqlite.prepare('SELECT MAX(at) AS at FROM fitness_water WHERE deleted_at IS NULL').get() as { at: number | null };
    return row.at;
  }

  addWater(ml: number, at = this.now()): WaterRow {
    const row: WaterRow = { id: this.newId(), at, ml, updatedAt: this.now() };
    this.sqlite.transaction(() => {
      this.sqlite.prepare('INSERT INTO fitness_water (id, at, ml, updated_at) VALUES (?, ?, ?, ?)').run(row.id, row.at, row.ml, row.updatedAt);
      this.outbox.record({ op: 'water.create', id: row.id, row }, 0);
    })();
    return row;
  }

  deleteWater(id: string): void {
    this.tombstone('fitness_water', 'water', id);
  }

  /** Weights, oldest first; from a local day on when given. */
  weights(fromDay?: string): WeightRow[] {
    const from = fromDay ? dayRange(fromDay)[0] : 0;
    const rows = this.sqlite
      .prepare('SELECT id, at, kg, updated_at FROM fitness_weights WHERE deleted_at IS NULL AND at >= ? ORDER BY at, id')
      .all(from) as { id: string; at: number; kg: number; updated_at: number }[];
    return rows.map((r) => ({ id: r.id, at: r.at, kg: r.kg, updatedAt: r.updated_at }));
  }

  addWeight(kg: number, at = this.now()): WeightRow {
    const row: WeightRow = { id: this.newId(), at, kg, updatedAt: this.now() };
    this.sqlite.transaction(() => {
      this.sqlite.prepare('INSERT INTO fitness_weights (id, at, kg, updated_at) VALUES (?, ?, ?, ?)').run(row.id, row.at, row.kg, row.updatedAt);
      this.outbox.record({ op: 'weight.create', id: row.id, row }, 0);
    })();
    return row;
  }

  deleteWeight(id: string): void {
    this.tombstone('fitness_weights', 'weight', id);
  }

  profile(): FitnessProfile | null {
    const row = this.sqlite.prepare('SELECT data FROM fitness_profile WHERE id = ? AND deleted_at IS NULL').get(PROFILE_ID) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as FitnessProfile) : null;
  }

  setProfile(p: Omit<FitnessProfile, 'updatedAt'>): FitnessProfile {
    const row: FitnessProfile = { ...p, updatedAt: this.now() };
    this.sqlite.transaction(() => {
      this.sqlite
        .prepare(
          `INSERT INTO fitness_profile (id, data, updated_at) VALUES (?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, deleted_at = NULL`,
        )
        .run(PROFILE_ID, JSON.stringify(row), row.updatedAt);
      this.outbox.record({ op: 'fitness.set', id: PROFILE_ID, row }, this.outbox.rowVersion('fitness', PROFILE_ID));
    })();
    return row;
  }

  private tombstone(table: string, entity: 'meal' | 'water' | 'weight', id: string): void {
    this.sqlite.transaction(() => {
      const changes = this.sqlite.prepare(`UPDATE ${table} SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL`).run(this.now(), id).changes;
      if (changes) this.outbox.record({ op: `${entity}.delete`, id }, this.outbox.rowVersion(entity, id));
    })();
  }
}
