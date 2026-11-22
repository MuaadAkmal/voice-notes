-- The Fitness tab's meal estimates (the `commands` function's `nutrition` route, Standard and Pro only):
-- estimates each account asked for per day, for their own cap on the LLM, and the account's plan for the
-- gate. Same shape as count_title: only the function touches them, over REST with the service role.

create table public.nutrition_usage (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  count integer not null default 0,
  primary key (user_id, day)
);

alter table public.nutrition_usage enable row level security;

revoke all on public.nutrition_usage from anon, authenticated;

create function public.count_nutrition(p_user uuid, p_day date, p_keep_days int default 30)
returns integer
language sql
set search_path = ''
as $$
  with old as (
    delete from public.nutrition_usage where user_id = p_user and day < p_day - p_keep_days
  )
  insert into public.nutrition_usage (user_id, day, count) values (p_user, p_day, 1)
  on conflict (user_id, day) do update set count = public.nutrition_usage.count + 1
  returning count;
$$;

revoke all on function public.count_nutrition(uuid, date, int) from public, anon, authenticated;
grant execute on function public.count_nutrition(uuid, date, int) to service_role;

-- The account's plan id ('free' without a row), as the other plan lookups read it.
create function public.account_plan(p_user uuid)
returns text
language sql
stable
set search_path = ''
as $$
  select coalesce((select a.plan from public.account_plans a where a.user_id = p_user), 'free');
$$;

revoke all on function public.account_plan(uuid) from public, anon, authenticated;
grant execute on function public.account_plan(uuid) to service_role;
