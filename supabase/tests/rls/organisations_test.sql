begin;

create extension if not exists pgtap with schema extensions;

select plan(12);

-- Fixtures run as the migration owner: three users, three live organisations
-- and one soft-deleted organisation. Alice is an active member of org one and
-- org two; org three belongs to Carol alone.

insert into auth.users (id, email, aud, role, created_at, updated_at)
values
  ('11111111-1111-4111-8111-111111111111', 'alice@example.test',
   'authenticated', 'authenticated', now(), now()),
  ('22222222-2222-4222-8222-222222222222', 'bob@example.test',
   'authenticated', 'authenticated', now(), now()),
  ('33333333-3333-4333-8333-333333333333', 'carol@example.test',
   'authenticated', 'authenticated', now(), now());

insert into public.organisations (id, name, slug, is_personal, created_by)
values
  ('10000000-0000-4000-8000-000000000001', 'Org One', 'org-one', false,
   '11111111-1111-4111-8111-111111111111'),
  ('10000000-0000-4000-8000-000000000002', 'Org Two', 'org-two', false,
   '22222222-2222-4222-8222-222222222222'),
  ('10000000-0000-4000-8000-000000000003', 'Org Three', 'org-three', false,
   '33333333-3333-4333-8333-333333333333');

insert into public.organisations (id, name, slug, is_personal, created_by, deleted_at)
values
  ('10000000-0000-4000-8000-000000000004', 'Org Deleted', 'org-deleted', false,
   '11111111-1111-4111-8111-111111111111', now());

insert into public.organisation_members (org_id, user_id, role, status)
values
  ('10000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'owner', 'active'),
  ('10000000-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', 'viewer', 'active'),
  ('10000000-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111', 'developer', 'active'),
  ('10000000-0000-4000-8000-000000000002', '22222222-2222-4222-8222-222222222222', 'owner', 'active'),
  ('10000000-0000-4000-8000-000000000003', '33333333-3333-4333-8333-333333333333', 'owner', 'active'),
  ('10000000-0000-4000-8000-000000000004', '11111111-1111-4111-8111-111111111111', 'owner', 'active');

select has_table('public', 'organisations', 'public.organisations exists');

select ok(
  (select relrowsecurity from pg_class where oid = 'public.organisations'::regclass),
  'row level security is enabled on public.organisations'
);

select cmp_ok(
  (
    select count(*)::int
      from pg_policies
     where schemaname = 'public' and tablename = 'organisations'
  ),
  '>=',
  1,
  'public.organisations has at least one policy'
);

select table_privs_are(
  'public',
  'organisations',
  'anon',
  array[]::text[],
  'anon holds no table privileges on public.organisations'
);

select table_privs_are(
  'public',
  'organisations',
  'authenticated',
  array['SELECT']::text[],
  'authenticated holds SELECT only on public.organisations'
);

-- Act as Alice through the same claims PostgREST supplies.
set local role authenticated;

select set_config(
  'request.jwt.claims',
  '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}',
  true
);

select is(
  (
    select count(*)::int
      from public.organisations
     where id = '10000000-0000-4000-8000-000000000001'
  ),
  1,
  'active member can read their organisation'
);

select is(
  (select count(*)::int from public.organisations),
  2,
  'member sees exactly the live organisations they belong to'
);

select is(
  (
    select count(*)::int
      from public.organisations
     where id = '10000000-0000-4000-8000-000000000003'
  ),
  0,
  'cross-tenant read returns zero rows'
);

select is(
  (
    select count(*)::int
      from public.organisations
     where id = '10000000-0000-4000-8000-000000000004'
  ),
  0,
  'soft-deleted organisation is invisible to its members'
);

select throws_ok(
  $$ insert into public.organisations (name, slug)
     values ('Mallory Org', 'mallory-org') $$,
  '42501',
  NULL,
  'direct client insert is denied (no INSERT privilege)'
);

select throws_ok(
  $$ update public.organisations set name = 'Mallory'
      where id = '10000000-0000-4000-8000-000000000001' $$,
  '42501',
  NULL,
  'direct client update is denied (no UPDATE privilege)'
);

select throws_ok(
  $$ delete from public.organisations
      where id = '10000000-0000-4000-8000-000000000001' $$,
  '42501',
  NULL,
  'direct client delete is denied (no DELETE privilege)'
);

reset role;

select * from finish();

rollback;
