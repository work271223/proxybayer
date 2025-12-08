-- Ensure row level security allows anon/auth roles to manage funnel entities
alter table if exists public.funnel_configs enable row level security;
alter table if exists public.funnel_config_assignments enable row level security;
alter table if exists public.manual_assignments enable row level security;
alter table if exists public.buyers enable row level security;

create policy if not exists "funnel_configs_full_access" on public.funnel_configs
  for all
  using (true)
  with check (true);

create policy if not exists "funnel_config_assignments_full_access" on public.funnel_config_assignments
  for all
  using (true)
  with check (true);

create policy if not exists "manual_assignments_full_access" on public.manual_assignments
  for all
  using (true)
  with check (true);

create policy if not exists "buyers_full_access" on public.buyers
  for all
  using (true)
  with check (true);
