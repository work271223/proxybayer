-- Funnel configuration storage
create table if not exists public.funnel_configs (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  steps jsonb not null,
  created_at timestamptz not null default now()
);

create table if not exists public.funnel_config_assignments (
  id uuid primary key default gen_random_uuid(),
  config_id uuid not null references public.funnel_configs (id) on delete cascade,
  scope jsonb not null,
  label text,
  locked boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.manual_assignments (
  id uuid primary key default gen_random_uuid(),
  buyers jsonb not null,
  scope jsonb not null,
  label text,
  created_at timestamptz not null default now()
);

-- Seed baseline funnel config if missing
insert into public.funnel_configs (name, description, steps)
select
  'Базовый поток Казахстан',
  'Дефолтный сценарий на два шага по GEO КЗ',
  '[
    {"id":"step-kz-1","title":"Шаг 1 · Казахстан","geo":"Казахстан","minLot":10,"price":110,"totalWanted":20},
    {"id":"step-kz-2","title":"Шаг 2 · Казахстан","geo":"Казахстан","minLot":20,"price":110,"totalWanted":50}
  ]'::jsonb
where not exists (
  select 1 from public.funnel_configs where name = 'Базовый поток Казахстан'
);

insert into public.funnel_config_assignments (config_id, scope, label, locked)
select
  cfg.id,
  '{"type":"all"}'::jsonb,
  'Базовый поток',
  true
from public.funnel_configs as cfg
where cfg.name = 'Базовый поток Казахстан'
  and not exists (
    select 1
    from public.funnel_config_assignments as a
    where a.config_id = cfg.id and a.locked = true
  );
