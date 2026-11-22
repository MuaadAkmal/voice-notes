import { describe, expect, it } from 'vitest';
import { BadRequest, LimitReached } from '../../../src/shared/commands/core';
import { handleCommands } from '../../../src/shared/commands/handler';
import { MemoryUsageStore } from '../../../src/shared/commands/store';
import { MAX_ITEMS, MAX_NUTRITION_TEXT, NeedsPaidPlan, NutritionCore, readNutrition } from '../../../src/shared/commands/nutrition';

const ROTI = { name: 'roti', quantity: '2 rotis ≈ 80 g', grams: 80, kcal: 240, protein: 8, carbs: 40, fat: 4 };
const reply = (items: unknown) => JSON.stringify({ items });

describe('readNutrition', () => {
  it('keeps well-formed items, one decimal', () => {
    expect(readNutrition(reply([ROTI]))).toEqual([ROTI]);
    expect(readNutrition(reply([{ ...ROTI, protein: 8.26 }]))[0].protein).toBe(8.3);
    const chai = { name: 'chai', quantity: '1 cup ≈ 150 ml', ml: 150, kcal: 90, protein: 3, carbs: 12, fat: 3 };
    expect(readNutrition(reply([chai]))).toEqual([chai]);
  });

  it('drops junk: prose, items without a name or kcal, negative numbers', () => {
    expect(readNutrition('Sure! Two rotis are about 240 kcal.')).toEqual([]);
    expect(readNutrition('null')).toEqual([]);
    expect(readNutrition(reply('roti'))).toEqual([]);
    expect(readNutrition(reply([{ ...ROTI, name: '' }, { ...ROTI, kcal: 'lots' }, { ...ROTI, fat: -2 }, ROTI]))).toEqual([ROTI]);
  });

  it('clamps an absurd estimate, fills missing carbs and fat with 0, and keeps at most 30 items', () => {
    expect(readNutrition(reply([{ ...ROTI, kcal: 50_000 }]))[0].kcal).toBe(3000);
    const { carbs: _c, fat: _f, ...bare } = ROTI;
    expect(readNutrition(reply([bare]))[0]).toMatchObject({ carbs: 0, fat: 0 });
    expect(readNutrition(reply(Array.from({ length: 40 }, () => ROTI)))).toHaveLength(MAX_ITEMS);
  });

  it('a quantity falls back to the name; an absurd measurement is left out', () => {
    const { quantity: _q, ...noQty } = ROTI;
    expect(readNutrition(reply([noQty]))[0].quantity).toBe('roti');
    expect(readNutrition(reply([{ ...ROTI, grams: 90_000 }]))[0].grams).toBeUndefined();
  });
});

function core(plan: string, o: { limit?: number; content?: string } = {}) {
  const asked: string[] = [];
  const c = new NutritionCore({
    chat: async (_system, user) => {
      asked.push(user);
      return o.content ?? reply([ROTI]);
    },
    usage: new MemoryUsageStore(),
    plan: async () => plan,
    dailyLimit: o.limit ?? 100,
    now: () => Date.parse('2026-11-22T10:00:00Z'),
  });
  return { c, asked };
}

describe('NutritionCore', () => {
  it('estimates a meal on Standard and Pro', async () => {
    for (const plan of ['standard', 'pro']) {
      const { c, asked } = core(plan);
      expect(await c.nutrition('u1', { text: '2 rotis' })).toEqual({ items: [ROTI] });
      expect(JSON.parse(asked[0])).toEqual({ meal: '2 rotis' });
    }
  });

  it('refuses Free without asking the model', async () => {
    const { c, asked } = core('free');
    await expect(c.nutrition('u1', { text: '2 rotis' })).rejects.toBeInstanceOf(NeedsPaidPlan);
    expect(asked).toEqual([]);
  });

  it('refuses empty or long text, and past the daily cap', async () => {
    const { c } = core('pro', { limit: 1 });
    await expect(c.nutrition('u1', { text: ' ' })).rejects.toBeInstanceOf(BadRequest);
    await expect(c.nutrition('u1', { text: 'x'.repeat(MAX_NUTRITION_TEXT + 1) })).rejects.toBeInstanceOf(BadRequest);
    await c.nutrition('u1', { text: 'dal' });
    await expect(c.nutrition('u1', { text: 'dal' })).rejects.toBeInstanceOf(LimitReached);
  });

  it('not food: no items', async () => {
    expect(await core('pro', { content: reply([]) }).c.nutrition('u1', { text: 'hello there' })).toEqual({ items: [] });
  });
});

describe('the nutrition route', () => {
  const post = (route: string) =>
    new Request(`https://x.supabase.co/functions/v1/commands/${route}`, { method: 'POST', headers: { authorization: 'Bearer good' }, body: '{"text":"dal"}' });
  const deps = (nutrition?: NutritionCore) => ({
    verify: async (jwt: string) => (jwt === 'good' ? { userId: 'u1' } : null),
    core: { resolve: async () => ({ action: 'none' as const, reason: 'no-match' as const }), remind: async () => ({ action: 'none' as const }) },
    nutrition,
    missing: [],
  });

  it('answers the items, and 403 needs_paid_plan on Free', async () => {
    const ok = await handleCommands(post('nutrition'), deps(core('pro').c));
    expect([ok.status, await ok.json()]).toEqual([200, { items: [ROTI] }]);
    const free = await handleCommands(post('nutrition'), deps(core('free').c));
    expect([free.status, await free.json()]).toEqual([403, { error: 'needs_paid_plan' }]);
  });

  it('is 404 where the route isn’t set up', async () => {
    expect((await handleCommands(post('nutrition'), deps())).status).toBe(404);
  });
});
