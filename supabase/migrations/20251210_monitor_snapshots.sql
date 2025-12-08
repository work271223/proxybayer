create table if not exists public.monitor_snapshots (
  stage smallint primary key,
  payload jsonb not null,
  next_sale_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.touch_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

drop trigger if exists monitor_snapshots_touch_updated_at on public.monitor_snapshots;

create trigger monitor_snapshots_touch_updated_at
  before update on public.monitor_snapshots
  for each row
  execute procedure public.touch_updated_at();

create index if not exists monitor_snapshots_next_sale_at_idx on public.monitor_snapshots (next_sale_at);
