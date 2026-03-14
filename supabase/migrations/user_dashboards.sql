-- ============================================================
-- Run this in Supabase → SQL Editor → New query → Run
-- ============================================================

-- 1. user_dashboards table — saves a dashboard per user
create table if not exists public.user_dashboards (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users(id) on delete cascade,
  upload_id     uuid not null,
  file_name     text,
  row_count     int  default 0,
  column_count  int  default 0,
  is_public     boolean default false,
  share_slug    text unique,
  created_at    timestamptz default now()
);

-- 2. Row Level Security — users can only see their own dashboards
alter table public.user_dashboards enable row level security;

create policy "Users can manage own dashboards"
  on public.user_dashboards
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Public dashboards readable by anyone (for share links)
create policy "Public dashboards are readable by anyone"
  on public.user_dashboards
  for select
  using (is_public = true);

-- 3. Index for fast slug lookups
create index if not exists user_dashboards_slug_idx
  on public.user_dashboards (share_slug)
  where share_slug is not null;

-- ============================================================
-- Done! Now go to Supabase → Authentication → Providers
-- and enable Email + Google OAuth
-- ============================================================
