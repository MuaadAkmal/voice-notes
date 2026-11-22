// What a fitness row may hold, checked on the server before it's stored and again on a PC before it's written
// (a row a PC can't store would stop that PC's whole pull). The same limits as the dashboard's IPC schemas.

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown, min: number, max: number) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const int = (v: unknown, min: number, max: number) => Number.isSafeInteger(v) && (v as number) >= min && (v as number) <= max;
const str = (v: unknown, max: number, min = 0) => typeof v === 'string' && v.length >= min && v.length <= max;
const oneOf = (v: unknown, values: readonly string[]) => typeof v === 'string' && values.includes(v);
const time = (v: unknown) => int(v, 0, Number.MAX_SAFE_INTEGER);
const optional = (v: unknown, check: (x: unknown) => boolean) => v === undefined || check(v);

const MEAL_KINDS = ['breakfast', 'lunch', 'dinner', 'snack'] as const;
const MEAL_STATUSES = ['pending', 'counted', 'failed'] as const;
const MAX_ITEMS = 30;

function validItem(v: unknown): boolean {
  return (
    isObj(v) &&
    str(v.name, 80, 1) &&
    str(v.quantity, 80) &&
    optional(v.grams, (x) => num(x, 0, 5000)) &&
    optional(v.ml, (x) => num(x, 0, 5000)) &&
    num(v.kcal, 0, 3000) &&
    num(v.protein, 0, 500) &&
    num(v.carbs, 0, 500) &&
    num(v.fat, 0, 500)
  );
}

/** Each meal field a create or an update may carry, with its check. */
const MEAL_FIELDS: Record<string, (v: unknown) => boolean> = {
  at: time,
  kind: (v) => oneOf(v, MEAL_KINDS),
  text: (v) => str(v, 1000),
  status: (v) => oneOf(v, MEAL_STATUSES),
  tries: (v) => int(v, 0, 1000),
  items: (v) => Array.isArray(v) && v.length <= MAX_ITEMS && v.every(validItem),
  updatedAt: time,
};

/** A meal update's fields: only these names, each well formed. */
export function validFitnessFields(fields: unknown): boolean {
  return isObj(fields) && Object.entries(fields).every(([k, v]) => MEAL_FIELDS[k]?.(v) ?? false);
}

function validProfile(p: Obj): boolean {
  const t = p.targets;
  return (
    oneOf(p.sex, ['male', 'female']) &&
    int(p.birthYear, 1900, 2100) &&
    num(p.heightCm, 100, 250) &&
    int(p.activity, 0, 4) &&
    oneOf(p.goal, ['lose', 'maintain', 'gain']) &&
    (p.targetKg === null || num(p.targetKg, 20, 400)) &&
    num(p.paceKgPerWeek, 0, 1) &&
    int(p.glassMl, 100, 1000) &&
    isObj(t) &&
    optional(t.kcal, (x) => int(x, 800, 6000)) &&
    optional(t.protein, (x) => int(x, 10, 400)) &&
    optional(t.waterMl, (x) => int(x, 500, 8000)) &&
    time(p.updatedAt)
  );
}

/** A whole fitness row of this kind (a create's or a pulled row's data). */
export function validFitnessRow(kind: 'meal' | 'water' | 'weight' | 'fitness', row: unknown): boolean {
  if (!isObj(row)) return false;
  switch (kind) {
    case 'meal':
      return Object.keys(MEAL_FIELDS).every((k) => MEAL_FIELDS[k](row[k]));
    case 'water':
      return time(row.at) && int(row.ml, 1, 5000) && time(row.updatedAt);
    case 'weight':
      return time(row.at) && num(row.kg, 20, 400) && time(row.updatedAt);
    case 'fitness':
      return validProfile(row);
  }
}
