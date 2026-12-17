-- Phase 6: public.transition_finding human lifecycle transitions (§9.1/§10.4).
begin;
create extension if not exists pgtap with schema extensions;
select plan(14);

insert into auth.users (id, email, aud, role, created_at, updated_at) values
  ('11111111-1111-4111-8111-111111111111', 'owner@example.test', 'authenticated', 'authenticated', now(), now()),
  ('22222222-2222-4222-8222-222222222222', 'dev@example.test', 'authenticated', 'authenticated', now(), now()),
  ('33333333-3333-4333-8333-333333333333', 'viewer@example.test', 'authenticated', 'authenticated', now(), now()),
  ('44444444-4444-4444-8444-444444444444', 'outsider@example.test', 'authenticated', 'authenticated', now(), now());

insert into public.organisations (id, name, slug, created_by) values
  ('10000000-0000-4000-8000-000000000001', 'Org A', 'org-a', '11111111-1111-4111-8111-111111111111');

insert into public.organisation_members (org_id, user_id, role, status) values
  ('10000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'owner', 'active'),
  ('10000000-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', 'developer', 'active'),
  ('10000000-0000-4000-8000-000000000001', '33333333-3333-4333-8333-333333333333', 'viewer', 'active');

insert into public.projects (id, org_id, name, slug, created_by) values
  ('b0000000-0000-4000-8000-000000000001',
   '10000000-0000-4000-8000-000000000001', 'Seed Project', 'seed-project',
   '11111111-1111-4111-8111-111111111111');

insert into public.repositories (id, project_id, github_repo_id, full_name, default_branch)
values
  ('c0000000-0000-4000-8000-000000000001',
   'b0000000-0000-4000-8000-000000000001', 7001, 'acme/web', 'main');

insert into public.scans
  (id, org_id, project_id, repository_id, external_id, commit_sha, ref,
   event, status, batches_expected, batches_received)
values
  ('d0000000-0000-4000-8000-000000000001',
   '10000000-0000-4000-8000-000000000001',
   'b0000000-0000-4000-8000-000000000001',
   'c0000000-0000-4000-8000-000000000001',
   'run-1', repeat('a', 40), 'refs/heads/main', 'push', 'complete', 1, 1);

insert into public.findings
  (id, org_id, project_id, fingerprint, scanner_id, rule_id, category,
   severity, status, first_seen_scan_id, last_seen_scan_id)
values
  ('e0000000-0000-4000-8000-000000000001',
   '10000000-0000-4000-8000-000000000001',
   'b0000000-0000-4000-8000-000000000001',
   repeat('a', 64), 'gitleaks', 'generic-api-key', 'secret',
   'high', 'open',
   'd0000000-0000-4000-8000-000000000001',
   'd0000000-0000-4000-8000-000000000001');

-- Developer: open -> accepted with reason works and is fully recorded.
select set_config('request.jwt.claims', '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}', true);
set local role authenticated;
select is(
  public.transition_finding('e0000000-0000-4000-8000-000000000001', 'accepted', 'fixture key in tests'),
  'accepted', 'developer can accept a risk with a reason');
select is(
  (select status from public.findings where id = 'e0000000-0000-4000-8000-000000000001'),
  'accepted', 'status persisted');
select is(
  (select resolved_at is not null from public.findings where id = 'e0000000-0000-4000-8000-000000000001'),
  true, 'resolved_at set for accepted');
select is(
  (select count(*)::int from public.finding_events where finding_id = 'e0000000-0000-4000-8000-000000000001' and actor_id = '22222222-2222-4222-8222-222222222222' and from_status = 'open' and to_status = 'accepted'),
  1, 'finding_event written');
-- Audit-row assertions run as service_role at the end: audit_logs
-- SELECT is admin-only under RLS, so a developer cannot count them.

-- accepted -> open (reopen by human) clears resolved_at.
select is(
  public.transition_finding('e0000000-0000-4000-8000-000000000001', 'open'),
  'open', 'developer can reopen an accepted finding');
select is(
  (select resolved_at is null from public.findings where id = 'e0000000-0000-4000-8000-000000000001'),
  true, 'resolved_at cleared on reopen');

-- accepted without a reason is rejected.
select throws_ok(
  $$select public.transition_finding('e0000000-0000-4000-8000-000000000001', 'accepted')$$,
  '23514', 'accepting a risk requires a reason', 'accepting without a reason is rejected');

-- Same-status is not a valid transition.
select throws_ok(
  $$select public.transition_finding('e0000000-0000-4000-8000-000000000001', 'open')$$,
  '23514', 'invalid finding transition open -> open', 'same-status transition rejected');

-- 'reopened' is system-only as a human target.
select throws_ok(
  $$select public.transition_finding('e0000000-0000-4000-8000-000000000001', 'reopened')$$,
  '23514', 'invalid finding transition open -> reopened', 'human cannot set reopened');
reset role;

-- Viewer (below developer) is denied.
select set_config('request.jwt.claims', '{"sub":"33333333-3333-4333-8333-333333333333","role":"authenticated"}', true);
set local role authenticated;
select throws_ok(
  $$select public.transition_finding('e0000000-0000-4000-8000-000000000001', 'false_positive')$$,
  '42501', 'active developer membership required', 'viewer cannot transition a finding');
reset role;

-- Outsider sees nothing and is denied the same way.
select set_config('request.jwt.claims', '{"sub":"44444444-4444-4444-8444-444444444444","role":"authenticated"}', true);
set local role authenticated;
select throws_ok(
  $$select public.transition_finding('e0000000-0000-4000-8000-000000000001', 'false_positive')$$,
  '42501', 'active developer membership required', 'outsider cannot transition a finding');
select is(
  (select count(*)::int from public.findings),
  0, 'outsider cannot see findings');
reset role;

-- Denied/invalid attempts wrote no extra events or audit rows.
select is(
  (select count(*)::int from public.finding_events where finding_id = 'e0000000-0000-4000-8000-000000000001'),
  2, 'only the two permitted transitions recorded events');
-- Harness-only: local service_role has no default grants (real Supabase
-- service_role bypasses RLS with table privileges), so grant SELECT first.
grant select on public.audit_logs to service_role;
set local role service_role;
select is(
  (select count(*)::int from public.audit_logs where action = 'finding.status_changed' and target_id = 'e0000000-0000-4000-8000-000000000001'),
  2, 'only the two permitted transitions recorded audit rows');
reset role;

select * from finish();
rollback;
