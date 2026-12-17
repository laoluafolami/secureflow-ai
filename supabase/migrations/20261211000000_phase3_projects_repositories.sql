-- Phase 3: projects, repositories, GitHub installations (architecture v3.2
-- §7.4/§7.5). Clients hold SELECT only; projects are created/archived via
-- SECURITY DEFINER RPCs that verify admin+ membership themselves;
-- installations and repositories are written only by the webhook Edge
-- Function under the service role.

create table public.github_installations (
  id uuid primary key default gen_random_uuid(),
  installation_id bigint not null unique,
  account_login text not null
    check (char_length(btrim(account_login)) between 1 and 39),
  account_id bigint not null,
  account_type text not null
    check (account_type in ('User', 'Organization')),
  org_id uuid not null
    references public.organisations (id) on delete restrict,
  suspended_at timestamptz,
  permissions jsonb not null default '{}'::jsonb
    check (jsonb_typeof(permissions) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index github_installations_org_idx
  on public.github_installations (org_id);

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null
    references public.organisations (id) on delete restrict,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  slug text not null
    check (slug ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  archived_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, slug)
);

create index projects_org_idx on public.projects (org_id);

create table public.repositories (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null
    references public.projects (id) on delete restrict,
  github_repo_id bigint not null unique,
  github_owner_id bigint,
  full_name text not null
    check (full_name ~ '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$'),
  default_branch text,
  private boolean not null default false,
  archived boolean not null default false,
  installation_id uuid
    references public.github_installations (id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index repositories_project_idx on public.repositories (project_id);
create index repositories_installation_idx
  on public.repositories (installation_id);

-- Privilege floor: clients SELECT only, anon nothing.
revoke all on table public.github_installations from public, anon, authenticated;
revoke all on table public.projects from public, anon, authenticated;
revoke all on table public.repositories from public, anon, authenticated;
grant select on table public.github_installations to authenticated;
grant select on table public.projects to authenticated;
grant select on table public.repositories to authenticated;

alter table public.github_installations enable row level security;
alter table public.projects enable row level security;
alter table public.repositories enable row level security;

create policy github_installations_select_admin
  on public.github_installations
  for select
  to authenticated
  using (app.is_member(org_id, 'admin'));

create policy projects_select_member
  on public.projects
  for select
  to authenticated
  using (app.is_member(org_id));

create policy repositories_select_member
  on public.repositories
  for select
  to authenticated
  using (
    exists (
      select 1
        from public.projects p
       where p.id = project_id
         and app.is_member(p.org_id)
    )
  );

-- Project RPCs (definer + self-check, §7.5).
create or replace function public.create_project(p_org uuid, p_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_slug text;
  v_candidate text;
  v_suffix int := 1;
  v_id uuid;
begin
  if v_actor is null
     or char_length(btrim(coalesce(p_name, ''))) not between 1 and 120 then
    raise exception 'a project name of 1 to 120 characters is required'
      using errcode = '23514';
  end if;
  perform app.require_org_admin(p_org);

  v_slug := btrim(
    regexp_replace(lower(btrim(p_name)), '[^a-z0-9]+', '-', 'g'), '-');
  if v_slug = '' then
    v_slug := 'project';
  end if;
  v_candidate := left(v_slug, 63);
  while exists (
      select 1 from public.projects
       where org_id = p_org and slug = v_candidate) loop
    v_suffix := v_suffix + 1;
    v_candidate := left(v_slug, 63 - char_length(v_suffix::text) - 1)
      || '-' || v_suffix::text;
  end loop;

  insert into public.projects (org_id, name, slug, created_by)
  values (p_org, btrim(p_name), v_candidate, v_actor)
  returning id into v_id;

  insert into public.audit_logs
    (org_id, actor_type, actor_id, action, target_type, target_id, metadata)
  values
    (p_org, 'user', v_actor, 'project.created',
     'project', v_id, jsonb_build_object('slug', v_candidate));

  return v_id;
end;
$$;

create or replace function public.archive_project(p_project uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_org uuid;
begin
  select org_id into v_org
    from public.projects where id = p_project;
  if v_org is null then
    raise exception 'project not found' using errcode = 'P0002';
  end if;
  perform app.require_org_admin(v_org);

  update public.projects
     set archived_at = now(), updated_at = now()
   where id = p_project and archived_at is null;
  if not found then
    return false;
  end if;

  insert into public.audit_logs
    (org_id, actor_type, actor_id, action, target_type, target_id, metadata)
  values
    (v_org, 'user', v_actor, 'project.archived',
     'project', p_project, '{}'::jsonb);
  return true;
end;
$$;

revoke all on function public.create_project(uuid, text) from public;
revoke all on function public.create_project(uuid, text) from anon;
grant execute on function public.create_project(uuid, text) to authenticated;
revoke all on function public.archive_project(uuid) from public;
revoke all on function public.archive_project(uuid) from anon;
grant execute on function public.archive_project(uuid) to authenticated;
