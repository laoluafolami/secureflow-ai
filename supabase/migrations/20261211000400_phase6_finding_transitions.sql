-- Phase 6: human finding transitions (§9.1 writes, §10.4 lifecycle).
--
-- Clients may SELECT findings but never write them. public.transition_finding()
-- is the only human write path: SECURITY DEFINER, actor derived from
-- auth.uid(), requires active developer+ membership in the finding's own
-- organisation, validates the transition, and in one transaction updates the
-- finding, appends a finding_events row and writes one audit row. Denied or
-- invalid transitions change nothing and write neither row.
--
-- Human targets are accepted / false_positive / fixed (manual confirmation)
-- and reopening back to open (or reopened from fixed). 'reopened' is a
-- system-only state (§10.4) and is rejected as a human target. Accepting a
-- risk requires a reason, so the decision stays auditable against policy.

create or replace function public.transition_finding(
  p_finding uuid,
  p_to_status text,
  p_reason text default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_org uuid;
  v_from text;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if v_actor is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  select org_id, status into v_org, v_from
    from public.findings
   where id = p_finding
   for update;
  if v_org is null or not app.is_member(v_org, 'developer') then
    raise exception 'active developer membership required'
      using errcode = '42501';
  end if;

  if char_length(v_reason) > 1000 then
    raise exception 'reason must be at most 1000 characters'
      using errcode = '23514';
  end if;
  if p_to_status = 'accepted' and v_reason = '' then
    raise exception 'accepting a risk requires a reason'
      using errcode = '23514';
  end if;

  if not (
    (v_from in ('open', 'reopened')
      and p_to_status in ('accepted', 'false_positive', 'fixed'))
    or (v_from = 'accepted'
      and p_to_status in ('open', 'false_positive'))
    or (v_from = 'false_positive'
      and p_to_status in ('open', 'accepted'))
    or (v_from = 'fixed' and p_to_status = 'reopened')
  ) then
    raise exception 'invalid finding transition % -> %', v_from, p_to_status
      using errcode = '23514';
  end if;

  update public.findings
     set status = p_to_status,
         resolved_at = case
           when p_to_status in ('fixed', 'accepted', 'false_positive')
             then now() else null end,
         updated_at = now()
   where id = p_finding;

  insert into public.finding_events
    (org_id, finding_id, actor_type, actor_id, from_status, to_status, reason)
  values
    (v_org, p_finding, 'user', v_actor, v_from, p_to_status,
     nullif(v_reason, ''));

  insert into public.audit_logs
    (org_id, actor_type, actor_id, action, target_type, target_id, metadata)
  values
    (v_org, 'user', v_actor, 'finding.status_changed',
     'finding', p_finding,
     jsonb_build_object(
       'from_status', v_from,
       'to_status', p_to_status,
       'reason', nullif(v_reason, '')));

  return p_to_status;
end;
$$;

revoke all on function public.transition_finding(uuid, text, text)
  from public;
revoke all on function public.transition_finding(uuid, text, text) from anon;
grant execute on function public.transition_finding(uuid, text, text)
  to authenticated;
