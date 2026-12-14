-- Household portraits: combine separately uploaded, individually processed dog photos.
-- Run this once in the Supabase SQL Editor before using the new dashboard feature.

create table if not exists public.household_portraits (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references auth.users(id) on delete cascade,
  household_label text not null default 'Household',
  source_job_ids uuid[] not null,
  season text not null check (season in ('winter', 'spring', 'summer', 'fall')),
  style text not null check (style in ('realistic', 'playful')),
  status text not null default 'queued'
    check (status in ('queued', 'processing', 'finished', 'needs_review', 'failed')),
  finished_path text,
  review_reason text,
  created_at timestamptz not null default now(),
  processed_at timestamptz,
  constraint household_portraits_source_count
    check (cardinality(source_job_ids) between 2 and 6)
);

create index if not exists household_portraits_created_by_created_at_idx
  on public.household_portraits (created_by, created_at desc);

alter table public.household_portraits enable row level security;
revoke all on table public.household_portraits from anon, authenticated;
grant all on table public.household_portraits to service_role;
