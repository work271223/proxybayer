-- Enable pgcrypto for gen_random_uuid (if not already enabled)
create extension if not exists pgcrypto;

-- Platform settings for feature flags (registration mode)
create table if not exists public.platform_settings (
  id text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

-- Invite codes table
create table if not exists public.invites (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  max_uses integer not null default 1 check (max_uses between 1 and 1000),
  used_count integer not null default 0,
  expires_at timestamptz,
  enabled boolean not null default true,
  created_by uuid references public.users (id),
  notes text,
  created_at timestamptz not null default now()
);

-- Track which invite was used for a user
alter table public.users
  add column if not exists invite_id uuid references public.invites (id);
