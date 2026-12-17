-- Phase 2 P2.2: tenancy tables, membership helper and RLS policies.
--
-- RLS is created IN the same migration as each table (plan §1.3). Clients get
-- SELECT only; organisations and memberships are mutated later by the
-- SECURITY DEFINER provisioning RPC and the org-membership Edge Function,
-- never by direct client writes (plan §3.5). Soft delete via deleted_at: no
-- hard delete in normal workflows, and foreign keys restrict hard deletes so
-- audit history cannot be cascade-deleted away.

create table public.organisations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  slug text not null unique
    check (slug ~ '^[a-z0-9][a-z0-9-]{2,62}$'),
  is_personal boolean not null default false,
  created_by uuid references auth.users (id) on delete set null,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- At most one live personal organisation per creator (plan P2.5). Shared
-- organisations are unaffected; the partial predicate only binds personal rows.
create unique index organisations_personal_creator_unique
  on public.organisations (created_by)
  where is_personal and created_by is not null and deleted_at is null;

create table public.organisation_members (
  org_id uuid not null
    references public.organisations (id) on delete restrict,
  user_id uuid not null
    references auth.users (id) on delete restrict,
  role text not null
    check (role in ('viewer', 'developer', 'security_manager', 'admin', 'owner')),
  status text not null
    check (status in ('active', 'invited', 'suspended', 'removed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, user_id)
);

-- Membership lookup key for the reverse direction (a user's organisations),
-- and the active-membership probe used by app.is_member().
create index organisation_members_user_idx
  on public.organisation_members (user_id, org_id);

-- The single canonical membership predicate. SECURITY DEFINER with a pinned
-- search_path reads the membership table as the owner, bypassing RLS, so
-- policies can use it without recursive policy evaluation on
-- organisation_members itself. Only 'active' memberships grant access;
-- invited, suspended and removed rows do not (plan §3.2 decision 1).
create or replace function app.is_member(
  p_org uuid,
  p_min_role text default 'viewer'
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.organisation_members m
     where m.org_id = p_org
       and m.user_id = auth.uid()
       and m.status = 'active'
       and app.role_rank(m.role) >= app.role_rank(p_min_role)
  );
$$;

revoke all on function app.is_member(uuid, text) from public;
revoke all on function app.is_member(uuid, text) from anon;
grant execute on function app.is_member(uuid, text) to authenticated;

-- Privilege floor: no client writes, no anon access at all (plan §3.5).
revoke all on table public.organisations from public, anon, authenticated;
revoke all on table public.organisation_members from public, anon, authenticated;
grant select on table public.organisations to authenticated;
grant select on table public.organisation_members to authenticated;

alter table public.organisations enable row level security;
alter table public.organisation_members enable row level security;

-- Organisations: active members see their non-deleted organisations.
create policy organisations_select_member
  on public.organisations
  for select
  to authenticated
  using (
    deleted_at is null
    and app.is_member(id)
  );

-- Members: active members see membership rows of their non-deleted
-- organisations (including their own row), so the client can resolve the
-- caller's role and the organisation switcher can list memberships. The org
-- existence check stops a soft-deleted organisation remaining visible
-- through this path.
create policy organisation_members_select_member
  on public.organisation_members
  for select
  to authenticated
  using (
    app.is_member(org_id)
    and exists (
      select 1
        from public.organisations o
       where o.id = org_id
         and o.deleted_at is null
    )
  );
