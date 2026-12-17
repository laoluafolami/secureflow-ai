-- public.profiles: one row per authenticated user (architecture §7.4).
--
-- Self-only in Phase 1: no organisations exist yet, so there is no legitimate
-- cross-user reader. Phase 2 may widen SELECT to active organisation
-- co-members once membership exists. No DELETE policy: profiles are removed
-- only by the auth.users cascade.

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  avatar_url text
);

alter table public.profiles enable row level security;

-- Supabase grants all table privileges to anon and authenticated by default.
-- Replace that with the minimum this phase needs: no DELETE, and nothing at
-- all for anon (or the implicit PUBLIC pseudo-role).
revoke all on table public.profiles from public, anon, authenticated;
grant select, insert, update on table public.profiles to authenticated;

create policy "profiles_select_own"
  on public.profiles
  for select
  to authenticated
  using (id = (select auth.uid()));

create policy "profiles_insert_own"
  on public.profiles
  for insert
  to authenticated
  with check (id = (select auth.uid()));

create policy "profiles_update_own"
  on public.profiles
  for update
  to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));
