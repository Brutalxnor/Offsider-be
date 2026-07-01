-- Run this once in the Supabase Dashboard -> SQL Editor.
-- Stores reusable, admin-defined bundles of permission keys (see
-- PERMISSIONS in src/types/database.ts) that can be applied to an
-- employee's custom permissions when creating/editing them.

create table if not exists public.role_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  permissions jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references auth.users(id)
);

alter table public.role_templates enable row level security;

drop policy if exists "role_templates_all_authenticated" on public.role_templates;
create policy "role_templates_all_authenticated"
  on public.role_templates for all
  to authenticated
  using (true)
  with check (true);
