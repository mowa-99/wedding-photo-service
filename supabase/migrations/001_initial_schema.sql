-- Wedding photo archive: initial schema
-- Run this in Supabase SQL Editor. Keep the project private.
create extension if not exists pgcrypto;

create table if not exists public.app_sessions (
  id uuid primary key default gen_random_uuid(),
  session_hash text not null unique,
  role text not null check (role in ('ADMIN', 'CAMERAMAN', 'GUEST_SHARED')),
  display_name text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists app_sessions_expiry_idx on public.app_sessions (expires_at);

create table if not exists public.photos (
  id uuid primary key,
  storage_key text not null unique,
  thumbnail_key text,
  nickname text not null,
  original_filename text not null,
  file_size_bytes bigint not null check (file_size_bytes > 0),
  mime_type text not null check (mime_type in ('image/jpeg', 'image/png', 'image/webp')),
  uploader_role text not null check (uploader_role in ('ADMIN', 'CAMERAMAN', 'GUEST_SHARED')),
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index if not exists photos_created_at_idx on public.photos (created_at desc) where deleted_at is null;

create table if not exists public.album_settings (
  id smallint primary key check (id = 1),
  is_open boolean not null default true,
  closed_at timestamptz,
  updated_at timestamptz not null default now()
);

insert into public.album_settings (id, is_open) values (1, true)
on conflict (id) do nothing;

create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_role text not null,
  action text not null,
  target_id uuid,
  created_at timestamptz not null default now()
);

-- Browser clients must never access these tables directly.
alter table public.app_sessions enable row level security;
alter table public.photos enable row level security;
alter table public.album_settings enable row level security;
alter table public.audit_logs enable row level security;

-- No client-facing policies are intentionally created. The Worker uses the
-- service-role key stored only as a Cloudflare secret.
