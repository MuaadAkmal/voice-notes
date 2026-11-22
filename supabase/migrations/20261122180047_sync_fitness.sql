-- Fitness rows ride the same sync (spec 2026-11-22-fitness-tab-design.md): meals, water, weights and the one
-- profile. The function only returns them to apps that name these kinds in a pull, so apps from before them
-- never receive a row they can't store.

alter table public.sync_rows drop constraint sync_rows_entity_check;
alter table public.sync_rows add constraint sync_rows_entity_check
  check (entity in ('note', 'page', 'folder', 'meal', 'water', 'weight', 'fitness'));
