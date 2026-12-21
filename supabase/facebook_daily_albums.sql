-- Track one Facebook album per local calendar day and each uploaded photo.
-- Run in the Supabase SQL Editor before enabling scheduled publishing.
create table if not exists public.facebook_daily_albums (
  local_date date primary key,
  facebook_album_id text,
  status text not null default 'pending' check (status in ('pending','publishing','published','failed')),
  photo_count integer not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  published_at timestamptz
);

create table if not exists public.facebook_album_photos (
  job_id uuid primary key references public.photo_jobs(id) on delete cascade,
  local_date date not null references public.facebook_daily_albums(local_date) on delete cascade,
  facebook_photo_id text,
  status text not null default 'pending' check (status in ('pending','uploading','published','failed')),
  last_error text,
  published_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.facebook_daily_albums enable row level security;
alter table public.facebook_album_photos enable row level security;
revoke all on public.facebook_daily_albums from anon, authenticated;
revoke all on public.facebook_album_photos from anon, authenticated;
