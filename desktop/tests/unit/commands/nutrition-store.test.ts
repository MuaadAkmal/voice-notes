import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { restPlan } from '../../../src/shared/commands/pg-store';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const migration = (suffix: string) =>
  fs.readFileSync(path.resolve('../supabase/migrations', fs.readdirSync('../supabase/migrations').find((f) => f.endsWith(suffix))!), 'utf8');

let pg: PGlite;
beforeAll(async () => {
  pg = new PGlite();
  await pg.exec(`create schema auth; create table auth.users (id uuid primary key);
    create role anon; create role authenticated; create role service_role;
    insert into auth.users values ('${A}'), ('${B}');`);
  await pg.exec(migration('_asr_usage.sql')); // plans, account_plans
  await pg.exec("insert into public.plans (id, monthly_seconds) values ('standard', 18000) on conflict do nothing");
  await pg.exec(migration('_nutrition.sql'));
}, 60_000);
afterAll(async () => {
  await pg?.close();
});

const one = async <T>(sql: string, params: unknown[]) => (await pg.query<T>(sql, params)).rows[0];

it('count_nutrition counts per account and per day', async () => {
  const count = (user: string, day: string) => one<{ n: number }>('select public.count_nutrition($1, $2) as n', [user, day]).then((r) => r.n);
  expect(await count(A, '2026-11-22')).toBe(1);
  expect(await count(A, '2026-11-22')).toBe(2);
  expect(await count(B, '2026-11-22')).toBe(1);
  expect(await count(A, '2026-11-23')).toBe(1);
});

it('account_plan answers the account’s plan, or free without one', async () => {
  const plan = (user: string) => one<{ p: string }>('select public.account_plan($1) as p', [user]).then((r) => r.p);
  expect(await plan(B)).toBe('free');
  await pg.exec(`insert into public.account_plans (user_id, plan) values ('${A}', 'standard')`);
  expect(await plan(A)).toBe('standard');
});

it('only the service role may run them', async () => {
  for (const fn of ['count_nutrition', 'account_plan']) {
    const grants = (
      await pg.query<{ grantee: string }>('select grantee from information_schema.routine_privileges where routine_name = $1', [fn])
    ).rows.map((r) => r.grantee);
    expect(grants, fn).toContain('service_role');
    for (const role of ['anon', 'authenticated', 'PUBLIC']) expect(grants, fn).not.toContain(role);
  }
});

it('the REST plan lookup calls account_plan with the service key, and fails loudly', async () => {
  const fetch = vi.fn(async () => new Response('"pro"'));
  expect(await restPlan({ url: 'https://p.supabase.co', serviceKey: 'sk', fetch: fetch as never })(A)).toBe('pro');
  const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe('https://p.supabase.co/rest/v1/rpc/account_plan');
  expect(init.headers).toMatchObject({ apikey: 'sk', authorization: 'Bearer sk' });
  expect(JSON.parse(init.body as string)).toEqual({ p_user: A });
  await expect(restPlan({ url: 'u', serviceKey: 'k', fetch: (async () => new Response('no', { status: 500 })) as never })(A)).rejects.toThrow('account_plan 500');
});
