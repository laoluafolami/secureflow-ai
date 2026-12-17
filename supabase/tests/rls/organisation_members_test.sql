begin;

create extension if not exists pgtap with schema extensions;

select plan(18);

-- Fixtures run as the migration owner: one organisation with all four
-- membership statuses, plus a second organisation proving cross-tenant
-- isolation. Only 'active' memberships may see rows or pass app.is_member().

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
   '22222222-2222-4222-8222-222222222222');

insert into public.organisation_members (org_id, user_id, role, status)
values
  ('10000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'owner', 'active'),
  ('10000000-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', 'viewer', 'active'),
  ('10000000-0000-4000-8000-000000000001', '33333333-3333-4333-8333-333333333333', 'developer', 'invited'),
  ('10000000-0000-4000-8000-000000000001', '44444444-4444-4444-8444-444444444444', 'admin', 'suspended'),
  ('10000000-0000-4000-8000-000000000001', '55555555-5555-4555-8555-555555555555', 'owner', 'removed'),
  ('10000000-0000-4000-8000-000000000002', '22222222-2222-4222-8222-222222222222', 'owner', 'active');

select has_table('public', 'organisation_members', 'public.organisation_members exists');

select ok(
  (select relrowsecurity from pg_class where oid = 'public.organisation_members'::regclass),
  'row level security is enabled on public.organisation_members'
);

select cmp_ok(
  (
    select count(*)::int
      from pg_policies
     where schemaname = 'public' and tablename = 'organisation_members'
  ),
  '>=',
  1,
  'public.organisation_members has at least one policy'
);

select table_privs_are(
  'public',
  'organisation_members',
  'anon',
  array[]::text[],
  'anon holds no table privileges on public.organisation_members'
);

select table_privs_are(
  'public',
  'organisation_members',
  'authenticated',
  array['SELECT']::text[],
  'authenticated holds SELECT only on public.organisation_members'
);

-- Active owner (Alice).
set local role authenticated;

select set_config(
  'request.jwt.claims',
  '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}',
  true
);

select is(
  (
    select count(*)::int
      from public.organisation_members
     where org_id = '10000000-0000-4000-8000-000000000001'
  ),
  5,
  'active member sees every membership row of their organisation'
);

select is(
  app.is_member('10000000-0000-4000-8000-000000000001'),
  true,
  'active owner passes is_member at the default viewer floor'
);

select is(
  app.is_member('10000000-0000-4000-8000-000000000001', 'owner'),
  true,
  'active owner passes is_member at the owner floor'
);

select is(
  (
    select count(*)::int
      from public.organisation_members
     where org_id = '10000000-0000-4000-8000-000000000002'
  ),
  0,
  'cross-tenant membership rows return zero rows'
);

select throws_ok(
  $$ insert into public.organisation_members (org_id, user_id, role, status)
     values ('10000000-0000-4000-8000-000000000001',
             '33333333-3333-4333-8333-333333333333', 'owner', 'active') $$,
  '42501',
  NULL,
  'direct client insert is denied (no INSERT privilege)'
);

-- Active viewer (Bob): membership yes, elevated floor no.
select set_config(
  'request.jwt.claims',
  '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}',
  true
);

select is(
  app.is_member('10000000-0000-4000-8000-000000000001'),
  true,
  'active viewer passes is_member at the default floor'
);

select is(
  app.is_member('10000000-0000-4000-8000-000000000001', 'developer'),
  false,
  'active viewer fails is_member at the developer floor'
);

-- Invited (Carol): no rows, no membership.
select set_config(
  'request.jwt.claims',
  '{"sub":"33333333-3333-4333-8333-333333333333","role":"authenticated"}',
  true
);

select is(
  (
    select count(*)::int
      from public.organisation_members
     where org_id = '10000000-0000-4000-8000-000000000001'
  ),
  0,
  'invited member sees no membership rows'
);

select is(
  app.is_member('10000000-0000-4000-8000-000000000001'),
  false,
  'invited member fails is_member'
);

-- Suspended (Dave, role admin but suspended): suspended outranks role.
select set_config(
  'request.jwt.claims',
  '{"sub":"44444444-4444-4444-8444-444444444444","role":"authenticated"}',
  true
);

select is(
  (
    select count(*)::int
      from public.organisation_members
     where org_id = '10000000-0000-4000-8000-000000000001'
  ),
  0,
  'suspended member sees no membership rows'
);

select is(
  app.is_member('10000000-0000-4000-8000-000000000001'),
  false,
  'suspended member fails is_member even with an admin role'
);

-- Removed (Erin, role owner but removed).
select set_config(
  'request.jwt.claims',
  '{"sub":"55555555-5555-4555-8555-555555555555","role":"authenticated"}',
  true
);

select is(
  app.is_member('10000000-0000-4000-8000-000000000001'),
  false,
  'removed member fails is_member even with an owner role'
);

select is(
  (
    select count(*)::int
      from public.organisation_members
     where org_id = '10000000-0000-4000-8000-000000000001'
  ),
  0,
  'removed member sees no membership rows'
);

reset role;

select * from finish();

rollback;
