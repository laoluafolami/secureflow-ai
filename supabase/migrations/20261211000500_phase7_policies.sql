-- Phase 7: security policies, publish RPC and verdict history (§10, modules 10).
--
-- Policies are versioned rows published through public.publish_policy()
-- (admin+ only, audited). The gate itself is evaluated locally in the
-- customer's workflow by the shared evaluator (supabase/functions/_shared/
-- policy/), so it survives a platform outage; advisory mode never blocks
-- and a missing policy bundle forces advisory (§4). Verdicts are recorded
-- through public.record_policy_evaluation() by developers+ so the dashboard
-- keeps a history. Clients hold SELECT only on both tables.

create table public.security_policies (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null
    references public.organisations (id) on delete restrict,
  project_id uuid
    references public.projects (id) on delete restrict,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  mode text not null check (mode in ('advisory', 'enforcing')),
  rules jsonb not null default '{}'::jsonb
    check (jsonb_typeof(rules) = 'object'),
  version int not null check (version >= 1),
  created_by uuid,
  published_at timestamptz not null default now()
);

create unique index security_policies_version_uidx
  on public.security_policies (
    org_id,
    coalesce(project_id, '00000000-0000-0000-0000-000000000000'::uuid),
    name,
    version
  );

create index security_policies_org_idx
  on public.security_policies (org_id, published_at desc);

create table public.policy_evaluations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null
    references public.organisations (id) on delete restrict,
  project_id uuid
    references public.projects (id) on delete restrict,
  scan_id uuid
    references public.scans (id) on delete restrict,
  policy_id uuid
    references public.security_policies (id) on delete restrict,
  mode text not null check (mode in ('advisory', 'enforcing')),
  verdict text not null check (verdict in ('pass', 'fail')),
  violations jsonb not null default '[]'::jsonb
    check (jsonb_typeof(violations) = 'array'),
  counts jsonb not null default '{}'::jsonb
    check (jsonb_typeof(counts) = 'object'),
  created_by uuid,
  created_at timestamptz not null default now()
);

create index policy_evaluations_org_idx
  on public.policy_evaluations (org_id, created_at desc);

revoke all on table public.security_policies, public.policy_evaluations
  from public, anon, authenticated;
grant select on table public.security_policies, public.policy_evaluations
  to authenticated;

alter table public.security_policies enable row level security;
alter table public.policy_evaluations enable row level security;

create policy security_policies_select_member
  on public.security_policies for select to authenticated
  using (app.is_member(org_id));

create policy policy_evaluations_select_member
  on public.policy_evaluations for select to authenticated
  using (app.is_member(org_id));

create or replace function public.publish_policy(
  p_org uuid,
  p_project uuid,
  p_name text,
  p_mode text,
  p_rules jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_name text := btrim(coalesce(p_name, ''));
  v_next_version int;
  v_id uuid;
begin
  if v_actor is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not app.is_member(p_org, 'admin') then
    raise exception 'active admin membership required' using errcode = '42501';
  end if;
  if p_mode not in ('advisory', 'enforcing') then
    raise exception 'policy mode must be advisory or enforcing' using errcode = '23514';
  end if;
  if char_length(v_name) not between 1 and 120 then
    raise exception 'policy name must be 1-120 characters' using errcode = '23514';
  end if;
  if jsonb_typeof(coalesce(p_rules, 'null'::jsonb)) <> 'object' then
    raise exception 'policy rules must be a JSON object' using errcode = '23514';
  end if;
  if p_project is not null and not exists (
    select 1 from public.projects
     where id = p_project and org_id = p_org
  ) then
    raise exception 'project does not belong to the organisation' using errcode = '23514';
  end if;

  select coalesce(max(version), 0) + 1 into v_next_version
    from public.security_policies
   where org_id = p_org
     and coalesce(project_id, '00000000-0000-0000-0000-000000000000'::uuid)
       = coalesce(p_project, '00000000-0000-0000-0000-000000000000'::uuid)
     and name = v_name;

  insert into public.security_policies
    (org_id, project_id, name, mode, rules, version, created_by)
  values
    (p_org, p_project, v_name, p_mode, p_rules, v_next_version, v_actor)
  returning id into v_id;

  insert into public.audit_logs
    (org_id, actor_type, actor_id, action, target_type, target_id, metadata)
  values
    (p_org, 'user', v_actor, 'policy.published',
     'security_policy', v_id,
     jsonb_build_object(
       'name', v_name, 'mode', p_mode, 'version', v_next_version,
       'project_id', p_project));

  return v_id;
end;
$$;

revoke all on function public.publish_policy(uuid, uuid, text, text, jsonb)
  from public;
revoke all on function public.publish_policy(uuid, uuid, text, text, jsonb)
  from anon;
grant execute on function public.publish_policy(uuid, uuid, text, text, jsonb)
  to authenticated;

create or replace function public.record_policy_evaluation(
  p_scan uuid,
  p_policy uuid,
  p_verdict text,
  p_violations jsonb,
  p_counts jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_org uuid;
  v_project uuid;
  v_mode text := 'advisory';
  v_id uuid;
begin
  if v_actor is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  select org_id, project_id into v_org, v_project
    from public.scans
   where id = p_scan;
  if v_org is null or not app.is_member(v_org, 'developer') then
    raise exception 'active developer membership required' using errcode = '42501';
  end if;

  if p_policy is not null then
    select mode into v_mode
      from public.security_policies
     where id = p_policy and org_id = v_org;
    if not found then
      raise exception 'policy does not belong to the organisation' using errcode = '23514';
    end if;
  end if;

  if p_verdict not in ('pass', 'fail') then
    raise exception 'verdict must be pass or fail' using errcode = '23514';
  end if;
  if jsonb_typeof(coalesce(p_violations, 'null'::jsonb)) <> 'array'
     or jsonb_typeof(coalesce(p_counts, 'null'::jsonb)) <> 'object' then
    raise exception 'violations must be an array and counts an object'
      using errcode = '23514';
  end if;

  insert into public.policy_evaluations
    (org_id, project_id, scan_id, policy_id, mode, verdict,
     violations, counts, created_by)
  values
    (v_org, v_project, p_scan, p_policy, v_mode, p_verdict,
     p_violations, p_counts, v_actor)
  returning id into v_id;

  insert into public.audit_logs
    (org_id, actor_type, actor_id, action, target_type, target_id, metadata)
  values
    (v_org, 'user', v_actor, 'policy.evaluated',
     'policy_evaluation', v_id,
     jsonb_build_object(
       'scan_id', p_scan, 'policy_id', p_policy,
       'mode', v_mode, 'verdict', p_verdict));

  return v_id;
end;
$$;

revoke all on function public.record_policy_evaluation(uuid, uuid, text, jsonb, jsonb)
  from public;
revoke all on function public.record_policy_evaluation(uuid, uuid, text, jsonb, jsonb)
  from anon;
grant execute on function public.record_policy_evaluation(uuid, uuid, text, jsonb, jsonb)
  to authenticated;
