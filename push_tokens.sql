-- Run this in the Supabase SQL editor (once) to enable push notifications.
-- Stores each device's Expo push token so the backend can deliver
-- notifications even when the mobile app is closed.

create table if not exists public.push_tokens (
  id uuid default gen_random_uuid() primary key,
  user_id uuid references auth.users(id) on delete cascade not null,
  token text not null unique,
  created_at timestamptz default timezone('utc'::text, now()) not null,
  updated_at timestamptz default timezone('utc'::text, now()) not null
);

create index if not exists push_tokens_user_id_idx on public.push_tokens (user_id);

-- The backend reads/writes this table with the service-role key, so RLS can stay
-- enabled with no public policies (service role bypasses RLS).
alter table public.push_tokens enable row level security;
