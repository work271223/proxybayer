create table if not exists public.buyers (
  id uuid primary key default gen_random_uuid(),
  nick text not null,
  total_wanted integer not null,
  min_lot integer not null,
  price numeric(12,2) not null,
  country text not null,
  reputation integer not null default 95 check (reputation between 0 and 100),
  scope jsonb,
  source text default 'auto',
  created_at timestamptz not null default now()
);

alter table if exists public.buyers add column if not exists scope jsonb;

create index if not exists buyers_country_idx on public.buyers (country);
create index if not exists buyers_scope_idx on public.buyers using gin (scope);
