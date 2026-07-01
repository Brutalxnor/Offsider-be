-- Run this once in the Supabase Dashboard -> SQL Editor.
-- Adds the `permissions` column to `profiles`, used to store an employee's
-- individually granted access (see PERMISSIONS in src/types/database.ts),
-- independent of their role/additional_roles.

alter table public.profiles
  add column if not exists permissions jsonb not null default '[]'::jsonb;
