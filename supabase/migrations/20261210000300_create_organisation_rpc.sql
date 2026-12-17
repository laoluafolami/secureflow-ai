-- Phase 2 P2.4/P2.5: organisation provisioning RPCs (plan §8.1 exception,
-- ADR 0004). The narrow SECURITY DEFINER exception: the migration owner
-- inserts into public.organisations / organisation_members / audit_logs on
-- behalf of an authenticated caller. Conditions, all enforced here:
--   * identity is derived only from auth.uid(); the caller can supply only
--     a display name (and, for create_organisation, the personal flag);
--   * search_path pinned to ''; execute revoked from public and anon;
--   * the creator's membership is hard-coded owner/active -- no caller
--     supplied role, status, created_by or is_personal override;
--   * every creation writes exactly one audit_logs row in the same txn;
--   * personal-org idempotency is enforced by the partial unique index
--     organisations_personal_creator_unique (P2.2), not by the client.

create or replace function app.provision_organisation(
  p_name text,
  p_personal boolean
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_name text := btrim(coalesce(p_name, ''));
  v_base text;
  v_slug text;
  v_org uuid;
  v_attempt int;
begin
  if v_actor is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  if p_personal then
    select id into v_org
      from public.organisations
     where created_by = v_actor
       and is_personal
       and deleted_at is null;
    if v_org is not null then
      return v_org;
    end if;
    if v_name = '' then
      v_name := 'Personal';
    end if;
  end if;

  if char_length(v_name) < 1 or char_length(v_name) > 120 then
    raise exception 'organisation name must be 1-120 characters'
      using errcode = '22023';
  end if;

  -- Slug is an identifier for display/URLs only, never a credential (plan
  -- decision 5): ascii-folded name plus a random suffix, retried on the
  -- unique constraint.
  v_base := substr(
    regexp_replace(
      regexp_replace(lower(v_name), '[^a-z0-9]+', '-', 'g'),
      '(^-+|-+$)', '', 'g'),
    1, 40);
  if v_base = '' then
    v_base := 'organisation';
  end if;

  v_attempt := 0;
  loop
    v_attempt := v_attempt + 1;
    if v_attempt > 5 then
      raise exception 'could not allocate a unique organisation slug'
        using errcode = '23505';
    end if;
    v_slug := v_base || '-' || substr(gen_random_uuid()::text, 1, 8);
    begin
      insert into public.organisations (name, slug, is_personal, created_by)
      values (v_name, v_slug, p_personal, v_actor)
      returning id into v_org;
      exit;
    exception when unique_violation then
      -- p_personal race: another transaction created it first.
      if p_personal then
        select id into v_org
          from public.organisations
         where created_by = v_actor
           and is_personal
           and deleted_at is null;
        if v_org is not null then
          return v_org;
        end if;
      end if;
    end;
  end loop;

  insert into public.organisation_members (org_id, user_id, role, status)
  values (v_org, v_actor, 'owner', 'active');

  insert into public.audit_logs
    (org_id, actor_type, actor_id, action, target_type, target_id, metadata)
  values
    (v_org, 'user', v_actor, 'organisation.created',
     'organisation', v_org,
     jsonb_build_object('is_personal', p_personal, 'slug', v_slug));

  return v_org;
end;
$$;

revoke all on function app.provision_organisation(text, boolean) from public;
revoke all on function app.provision_organisation(text, boolean) from anon;
revoke all on function app.provision_organisation(text, boolean) from authenticated;

create or replace function public.create_organisation(
  p_name text,
  p_personal boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  return app.provision_organisation(p_name, coalesce(p_personal, false));
end;
$$;

revoke all on function public.create_organisation(text, boolean) from public;
revoke all on function public.create_organisation(text, boolean) from anon;
grant execute on function public.create_organisation(text, boolean) to authenticated;

-- Idempotent personal-organisation provisioning (P2.5): returns the caller's
-- existing live personal organisation or creates it. Safe to call on every
-- sign-in; the partial unique index guarantees at most one.
create or replace function public.ensure_personal_organisation(
  p_name text default 'Personal'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  return app.provision_organisation(p_name, true);
end;
$$;

revoke all on function public.ensure_personal_organisation(text) from public;
revoke all on function public.ensure_personal_organisation(text) from anon;
grant execute on function public.ensure_personal_organisation(text) to authenticated;

-- Soft delete (part of P2.4): admin+ only, hides the organisation from
-- members through the P2.2 policies, and is audited. No hard delete exists.
create or replace function public.delete_organisation(p_org uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
begin
  if v_actor is null or not app.is_member(p_org, 'admin') then
    raise exception 'admin membership required' using errcode = '42501';
  end if;

  update public.organisations
     set deleted_at = now(), updated_at = now()
   where id = p_org and deleted_at is null;

  insert into public.audit_logs
    (org_id, actor_type, actor_id, action, target_type, target_id, metadata)
  values
    (p_org, 'user', v_actor, 'organisation.deleted',
     'organisation', p_org, '{}'::jsonb);

  return true;
end;
$$;

revoke all on function public.delete_organisation(uuid) from public;
revoke all on function public.delete_organisation(uuid) from anon;
grant execute on function public.delete_organisation(uuid) to authenticated;
