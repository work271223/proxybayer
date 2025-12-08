-- Drop and re-create table to ensure clean schema with priority_rank from start
drop table if exists public.buyers cascade;

create table public.buyers (
  id uuid primary key default gen_random_uuid(),
  nick text not null,
  total_wanted integer not null,
  min_lot integer not null,
  price numeric(12,2) not null,
  country text not null,
  reputation integer not null default 95 check (reputation between 0 and 100),
  scope jsonb,
  source text default 'auto',
  priority_rank integer not null default 0,
  created_at timestamptz not null default now()
);

create index buyers_country_idx on public.buyers (country);
create index buyers_scope_idx on public.buyers using gin (scope);
create index buyers_priority_rank_idx on public.buyers (priority_rank asc, created_at desc);

-- Restore RLS policy
alter table public.buyers enable row level security;
create policy "buyers_full_access" on public.buyers
  for all
  using (true)
  with check (true);
