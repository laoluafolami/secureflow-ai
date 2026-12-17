-- Phase 7: publish_policy (admin+) and record_policy_evaluation (developer+).
begin;
create extension if not exists pgtap with schema extensions;
select plan(11);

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

-- Viewer cannot publish (admin required); nothing is written.
select set_config('request.jwt.claims', '{"sub":"33333333-3333-4333-8333-333333333333","role":"authenticated"}', true);
set local role authenticated;
select throws_ok(
  format($q$select public.publish_policy('10000000-0000-4000-8000-000000000001', null, 'gate', 'enforcing', '{}'::jsonb)$q$),
  '42501', 'active admin membership required',
  'viewer cannot publish a policy');
select is(
  (select count(*)::int from public.security_policies),
  0, 'denied publish wrote no policy');

-- Outsider cannot record an evaluation either.
select set_config('request.jwt.claims', '{"sub":"44444444-4444-4444-8444-444444444444","role":"authenticated"}', true);
select throws_ok(
  format($q$select public.record_policy_evaluation('d0000000-0000-4000-8000-000000000001', null, 'pass', '[]'::jsonb, '{}'::jsonb)$q$),
  '42501', 'active developer membership required',
  'outsider cannot record an evaluation');

-- Owner publishes version 1, then version 2 of the same name.
select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}', true);
select public.publish_policy(
  '10000000-0000-4000-8000-000000000001', null, 'gate', 'advisory',
  '{"max_critical": 0}'::jsonb);
select is(
  (select version from public.security_policies where name = 'gate'),
  1, 'first publish is version 1');
select public.publish_policy(
  '10000000-0000-4000-8000-000000000001', null, 'gate', 'enforcing',
  '{"max_critical": 0, "max_high": 2}'::jsonb);
select is(
  (select version from public.security_policies where name = 'gate' and mode = 'enforcing'),
  2, 'second publish is version 2');
select is(
  (select mode from public.security_policies where name = 'gate' and version = 2),
  'enforcing', 'version 2 carries the new mode');

-- Developer records a verdict against the enforcing policy.
select set_config('request.jwt.claims', '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}', true);
select ok(
  public.record_policy_evaluation(
    'd0000000-0000-4000-8000-000000000001',
    (select id from public.security_policies where version = 2),
    'fail', '[{"field":"max_critical","actual":1,"limit":0}]'::jsonb,
    '{"critical":1}'::jsonb) is not null,
  'developer can record a policy evaluation');
select is(
  (select verdict from public.policy_evaluations),
  'fail', 'evaluation verdict persisted');
select is(
  (select mode from public.policy_evaluations),
  'enforcing', 'evaluation mode copied from the policy');

-- Audit trail: two publishes + one evaluation.
reset role;
grant select on public.audit_logs to service_role;
set local role service_role;
select is(
  (select count(*)::int from public.audit_logs where action = 'policy.published'),
  2, 'both publishes audited');
select is(
  (select count(*)::int from public.audit_logs where action = 'policy.evaluated'),
  1, 'evaluation audited');
reset role;

select * from finish();
rollback;
