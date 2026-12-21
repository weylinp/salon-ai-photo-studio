-- Track each approved photo published as its own Facebook Page post.
-- Run in Supabase SQL Editor before enabling scheduled publishing.
create table if not exists public.facebook_post_photos (
  job_id uuid primary key references public.photo_jobs(id) on delete cascade,
  local_date date not null,
  facebook_photo_id text,
  status text not null default 'uploading' check (status in ('uploading','published','failed')),
  last_error text,
  published_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.facebook_post_photos enable row level security;
revoke all on public.facebook_post_photos from anon, authenticated;
