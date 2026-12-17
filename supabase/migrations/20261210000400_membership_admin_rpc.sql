-- Phase 2 P2.8: membership administration RPCs and the role matrix.
--
-- Every function is SECURITY DEFINER with a pinned search_path, revokes
-- execute from public/anon, derives the actor from auth.uid(), verifies the
-- actor's active admin+ membership itself, and writes exactly one audit row
-- per permitted change in the same transaction. Denied actions change
-- nothing and write no audit row. Matrix (plan decisions 2-4):
--   * admin+ administers members; an owner may act on an admin, an admin
--     may act only on roles strictly below admin;
--   * nobody changes their own role or status;
--   * 'owner' is granted only through transfer_ownership();
--   * the last active owner cannot be demoted, suspended or removed
--     (the organisation row lock serialises concurrent admin actions).

create or replace function app.require_org_admin(p_org uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
begin
  if v_actor is null
     or not app.is_member(p_org, 'admin')
     or exists (
       select 1 from public.organisations
        where id = p_org and deleted_at is not null) then
    raise exception 'active admin membership required'
      using errcode = '42501';
  end if;
  return v_actor;
end;
$$;

revoke all on function app.require_org_admin(uuid) from public;
revoke all on function app.require_org_admin(uuid) from anon;
revoke all on function app.require_org_admin(uuid) from authenticated;

create or replace function app.assert_not_last_owner(p_org uuid, p_user uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
       select 1 from public.organisation_members
        where org_id = p_org and user_id = p_user
          and role = 'owner' and status = 'active')
     and (
       select count(*) from public.organisation_members
        where org_id = p_org and role = 'owner' and status = 'active') <= 1 then
    raise exception 'the last active owner cannot be demoted, suspended or removed'
      using errcode = '23514';
  end if;
end;
$$;

revoke all on function app.assert_not_last_owner(uuid, uuid) from public;
revoke all on function app.assert_not_last_owner(uuid, uuid) from anon;
revoke all on function app.assert_not_last_owner(uuid, uuid) from authenticated;

create or replace function app.assert_may_administer(
  p_org uuid, p_actor uuid, p_target uuid
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_role text;
  v_target_role text;
begin
  if p_actor = p_target then
    raise exception 'members cannot administer themselves'
      using errcode = '42501';
  end if;
  select role into v_actor_role
    from public.organisation_members
   where org_id = p_org and user_id = p_actor and status = 'active';
  select role into v_target_role
    from public.organisation_members
   where org_id = p_org and user_id = p_target;
  if v_target_role is null then
    raise exception 'target is not a member of this organisation'
      using errcode = '42501';
  end if;
  -- An owner may act on anyone but themselves; anyone else must strictly
  -- outrank the target's current role.
  if v_actor_role <> 'owner'
     and app.role_rank(v_actor_role) <= app.role_rank(v_target_role) then
    raise exception 'insufficient rank to administer this member'
      using errcode = '42501';
  end if;
  return v_target_role;
end;
$$;

revoke all on function app.assert_may_administer(uuid, uuid, uuid) from public;
revoke all on function app.assert_may_administer(uuid, uuid, uuid) from anon;
revoke all on function app.assert_may_administer(uuid, uuid, uuid) from authenticated;

create or replace function public.set_member_role(
  p_org uuid,
  p_user uuid,
  p_role text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid;
  v_from_role text;
begin
  v_actor := app.require_org_admin(p_org);
  if p_role not in ('viewer', 'developer', 'security_manager', 'admin') then
    raise exception 'role must be viewer, developer, security_manager or admin; ownership transfers separately'
      using errcode = '22023';
  end if;

  perform 1 from public.organisations where id = p_org for update;
  perform 1 from public.organisation_members
   where org_id = p_org and user_id = p_user for update;

  v_from_role := app.assert_may_administer(p_org, v_actor, p_user);
  if (select status from public.organisation_members
       where org_id = p_org and user_id = p_user) = 'removed' then
    raise exception 'a removed member must be reactivated before a role change'
      using errcode = '23514';
  end if;
  perform app.assert_not_last_owner(p_org, p_user);

  update public.organisation_members
     set role = p_role, updated_at = now()
   where org_id = p_org and user_id = p_user;

  insert into public.audit_logs
    (org_id, actor_type, actor_id, action, target_type, target_id, metadata)
  values
    (p_org, 'user', v_actor, 'organisation.member_role_changed',
     'organisation_member', p_user,
     jsonb_build_object('from_role', v_from_role, 'to_role', p_role));

  return true;
end;
$$;

revoke all on function public.set_member_role(uuid, uuid, text) from public;
revoke all on function public.set_member_role(uuid, uuid, text) from anon;
grant execute on function public.set_member_role(uuid, uuid, text) to authenticated;

create or replace function public.set_member_status(
  p_org uuid,
  p_user uuid,
  p_status text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid;
  v_from_status text;
  v_action text;
begin
  v_actor := app.require_org_admin(p_org);
  if p_status not in ('active', 'suspended', 'removed') then
    raise exception 'status must be active, suspended or removed'
      using errcode = '22023';
  end if;

  perform 1 from public.organisations where id = p_org for update;
  perform 1 from public.organisation_members
   where org_id = p_org and user_id = p_user for update;

  perform app.assert_may_administer(p_org, v_actor, p_user);
  select status into v_from_status
    from public.organisation_members
   where org_id = p_org and user_id = p_user;

  if p_status = 'active' and v_from_status not in ('suspended', 'invited', 'removed') then
    raise exception 'only a suspended, invited or removed member can be reactivated'
      using errcode = '23514';
  end if;
  if p_status = 'suspended' and v_from_status <> 'active' then
    raise exception 'only an active member can be suspended'
      using errcode = '23514';
  end if;
  if p_status = 'removed' and v_from_status = 'removed' then
    raise exception 'member is already removed'
      using errcode = '23514';
  end if;
  if p_status <> 'active' then
    perform app.assert_not_last_owner(p_org, p_user);
  end if;

  -- Reactivation reuses the existing row: no second membership is created.
  update public.organisation_members
     set status = p_status, updated_at = now()
   where org_id = p_org and user_id = p_user;

  v_action := case p_status
    when 'active' then 'organisation.member_reactivated'
    when 'suspended' then 'organisation.member_suspended'
    else 'organisation.member_removed'
  end;

  insert into public.audit_logs
    (org_id, actor_type, actor_id, action, target_type, target_id, metadata)
  values
    (p_org, 'user', v_actor, v_action,
     'organisation_member', p_user,
     jsonb_build_object('from_status', v_from_status, 'to_status', p_status));

  return true;
end;
$$;

revoke all on function public.set_member_status(uuid, uuid, text) from public;
revoke all on function public.set_member_status(uuid, uuid, text) from anon;
grant execute on function public.set_member_status(uuid, uuid, text) to authenticated;

-- The only path that grants 'owner': the current owner (the sole owner, or
-- any owner) transfers ownership, becoming admin in the same transaction.
create or replace function public.transfer_ownership(
  p_org uuid,
  p_user uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
begin
  if v_actor is null
     or not app.is_member(p_org, 'owner')
     or exists (
       select 1 from public.organisations
        where id = p_org and deleted_at is not null) then
    raise exception 'active owner membership required'
      using errcode = '42501';
  end if;
  if v_actor = p_user then
    raise exception 'ownership cannot be transferred to oneself'
      using errcode = '42501';
  end if;

  perform 1 from public.organisations where id = p_org for update;
  perform 1 from public.organisation_members
   where org_id = p_org and user_id = p_user for update;

  if not exists (
       select 1 from public.organisation_members
        where org_id = p_org and user_id = p_user and status = 'active') then
    raise exception 'the new owner must be an active member'
      using errcode = '23514';
  end if;

  update public.organisation_members
     set role = 'admin', updated_at = now()
   where org_id = p_org and user_id = v_actor;
  update public.organisation_members
     set role = 'owner', updated_at = now()
   where org_id = p_org and user_id = p_user;

  insert into public.audit_logs
    (org_id, actor_type, actor_id, action, target_type, target_id, metadata)
  values
    (p_org, 'user', v_actor, 'organisation.ownership_transferred',
     'organisation_member', p_user, '{}'::jsonb);

  return true;
end;
$$;

revoke all on function public.transfer_ownership(uuid, uuid) from public;
revoke all on function public.transfer_ownership(uuid, uuid) from anon;
grant execute on function public.transfer_ownership(uuid, uuid) to authenticated;
