begin;

create extension if not exists pgtap with schema extensions;

select plan(13);

-- Fixtures run as the migration owner: two organisations with one audit row
-- each. Org one spans every role below admin; only admin+ may read its log.

insert into auth.users (id, email, aud, role, created_at, updated_at)
values
  ('11111111-1111-4111-8111-111111111111', 'alice@example.test',
   'authenticated', 'authenticated', now(), now()),
  ('22222222-2222-4222-8222-222222222222', 'bob@example.test',
   'authenticated', 'authenticated', now(), now()),
  ('33333333-3333-4333-8333-333333333333', 'carol@example.test',
   'authenticated', 'authenticated', now(), now()),
  ('44444444-4444-4444-8444-444444444444', 'dave@example.test',
   'authenticated', 'authenticated', now(), now()),
  ('55555555-5555-4555-8555-555555555555', 'erin@example.test',
   'authenticated', 'authenticated', now(), now());

insert into public.organisations (id, name, slug, created_by)
values
  ('10000000-0000-4000-8000-000000000001', 'Org One', 'org-one',
   '11111111-1111-4111-8111-111111111111'),
  ('10000000-0000-4000-8000-000000000002', 'Org Two', 'org-two',
   '55555555-5555-4555-8555-555555555555');

insert into public.organisation_members (org_id, user_id, role, status)
values
  ('10000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'owner', 'active'),
  ('10000000-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', 'admin', 'active'),
  ('10000000-0000-4000-8000-000000000001', '33333333-3333-4333-8333-333333333333', 'security_manager', 'active'),
  ('10000000-0000-4000-8000-000000000001', '44444444-4444-4444-8444-444444444444', 'viewer', 'active'),
  ('10000000-0000-4000-8000-000000000002', '55555555-5555-4555-8555-555555555555', 'owner', 'active');

insert into public.audit_logs (org_id, actor_type, actor_id, action, target_type, target_id)
values
  ('10000000-0000-4000-8000-000000000001', 'user',
   '11111111-1111-4111-8111-111111111111', 'organisation.created',
   'organisation', '10000000-0000-4000-8000-000000000001'),
  ('10000000-0000-4000-8000-000000000002', 'user',
   '55555555-5555-4555-8555-555555555555', 'organisation.created',
   'organisation', '10000000-0000-4000-8000-000000000002');

select has_table('public', 'audit_logs', 'public.audit_logs exists');

select ok(
  (select relrowsecurity from pg_class where oid = 'public.audit_logs'::regclass),
  'row level security is enabled on public.audit_logs'
);

select cmp_ok(
  (
    select count(*)::int
      from pg_policies
     where schemaname = 'public' and tablename = 'audit_logs'
  ),
  '>=',
  1,
  'public.audit_logs has at least one policy'
);

select table_privs_are(
  'public',
  'audit_logs',
  'anon',
  array[]::text[],
  'anon holds no table privileges on public.audit_logs'
);

select table_privs_are(
  'public',
  'audit_logs',
  'authenticated',
  array['SELECT']::text[],
  'authenticated holds SELECT only on public.audit_logs (append-only for clients)'
);

-- Admin of org one (Bob).
set local role authenticated;

select set_config(
  'request.jwt.claims',
  '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}',
  true
);

select is(
  (
    select count(*)::int
      from public.audit_logs
     where org_id = '10000000-0000-4000-8000-000000000001'
  ),
  1,
  'admin member can read their organisation audit log'
);

select is(
  (
    select count(*)::int
      from public.audit_logs
     where org_id = '10000000-0000-4000-8000-000000000002'
  ),
  0,
  'admin of one organisation cannot read another organisation audit log'
);

select throws_ok(
  $$ insert into public.audit_logs (org_id, actor_type, action, target_type)
     values ('10000000-0000-4000-8000-000000000001', 'user', 'forged.action', 'organisation') $$,
  '42501',
  NULL,
  'client insert into the audit log is denied (no INSERT privilege)'
);

select throws_ok(
  $$ update public.audit_logs set action = 'tampered'
      where org_id = '10000000-0000-4000-8000-000000000001' $$,
  '42501',
  NULL,
  'client update of the audit log is denied (no UPDATE privilege)'
);

select throws_ok(
  $$ delete from public.audit_logs
      where org_id = '10000000-0000-4000-8000-000000000001' $$,
  '42501',
  NULL,
  'client delete from the audit log is denied (no DELETE privilege)'
);

-- Security manager (below admin) of org one (Carol).
select set_config(
  'request.jwt.claims',
  '{"sub":"33333333-3333-4333-8333-333333333333","role":"authenticated"}',
  true
);

select is(
  (
    select count(*)::int
      from public.audit_logs
     where org_id = '10000000-0000-4000-8000-000000000001'
  ),
  0,
  'member below admin cannot read the audit log'
);

-- Viewer of org one (Dave).
select set_config(
  'request.jwt.claims',
  '{"sub":"44444444-4444-4444-8444-444444444444","role":"authenticated"}',
  true
);

select is(
  (
    select count(*)::int
      from public.audit_logs
     where org_id = '10000000-0000-4000-8000-000000000001'
  ),
  0,
  'viewer cannot read the audit log'
);

-- Owner of org two (Erin): sees only her own organisation's row.
select set_config(
  'request.jwt.claims',
  '{"sub":"55555555-5555-4555-8555-555555555555","role":"authenticated"}',
  true
);

select is(
  (select count(*)::int from public.audit_logs),
  1,
  'org two owner sees exactly her own organisation audit row'
);

reset role;

select * from finish();

rollback;
