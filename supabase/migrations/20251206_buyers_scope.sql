alter table if exists public.buyers
  add column if not exists scope jsonb;
