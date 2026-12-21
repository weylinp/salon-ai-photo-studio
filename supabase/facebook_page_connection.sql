-- Run this in the Supabase SQL Editor before enabling Facebook connection.
-- The access token is encrypted by the server before it is stored.
create table if not exists public.facebook_page_connection (
  id integer primary key check (id = 1),
  page_id text not null,
  page_name text not null,
  encrypted_page_token text not null,
  connected_by uuid not null references auth.users(id) on delete restrict,
  connected_at timestamptz not null default now()
);

alter table public.facebook_page_connection enable row level security;
revoke all on public.facebook_page_connection from anon, authenticated;
