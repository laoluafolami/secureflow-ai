begin;

create extension if not exists pgtap with schema extensions;

select plan(21);

-- Fixtures: org X with the full role ladder plus suspended/removed members,
-- and org Y (Dave is its owner) for cross-tenant attempts. Users:
-- 1 Alice (owner X), 2 Bob (admin X), 3 Carol (security_manager X),
-- 4 Dave (developer X, owner Y), 5 Erin (viewer X), 6 Frank (admin X,
-- suspended), 7 Grace (developer X, removed).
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
   'authenticated', 'authenticated', now(), now()),
  ('66666666-6666-4666-8666-666666666666', 'frank@example.test',
   'authenticated', 'authenticated', now(), now()),
  ('77777777-7777-4777-8777-777777777777', 'grace@example.test',
   'authenticated', 'authenticated', now(), now());

insert into public.organisations (id, name, slug, is_personal, created_by)
values
  ('10000000-0000-4000-8000-000000000001', 'Org X', 'org-x', false,
   '11111111-1111-4111-8111-111111111111'),
  ('10000000-0000-4000-8000-000000000002', 'Org Y', 'org-y', false,
   '44444444-4444-4444-8444-444444444444');

insert into public.organisation_members (org_id, user_id, role, status)
values
  ('10000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'owner', 'active'),
  ('10000000-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', 'admin', 'active'),
  ('10000000-0000-4000-8000-000000000001', '33333333-3333-4333-8333-333333333333', 'security_manager', 'active'),
  ('10000000-0000-4000-8000-000000000001', '44444444-4444-4444-8444-444444444444', 'developer', 'active'),
  ('10000000-0000-4000-8000-000000000001', '55555555-5555-4555-8555-555555555555', 'viewer', 'active'),
  ('10000000-0000-4000-8000-000000000001', '66666666-6666-4666-8666-666666666666', 'admin', 'suspended'),
  ('10000000-0000-4000-8000-000000000001', '77777777-7777-4777-8777-777777777777', 'developer', 'removed'),
  ('10000000-0000-4000-8000-000000000002', '44444444-4444-4444-8444-444444444444', 'owner', 'active');

select has_function(
  'public', 'set_member_role', array['uuid', 'uuid', 'text'],
  'public.set_member_role(uuid, uuid, text) exists'
);

select is(
  has_function_privilege('anon', 'public.transfer_ownership(uuid, uuid)', 'EXECUTE'),
  false,
  'anon cannot execute transfer_ownership'
);

-- Act as Alice, owner of org X.
set local role authenticated;
select set_config(
  'request.jwt.claims',
  '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}',
  true
);

select is(
  public.set_member_role(
    '10000000-0000-4000-8000-000000000001',
    '22222222-2222-4222-8222-222222222222', 'security_manager'),
  true,
  'owner demotes an admin to security_manager'
);

select is(
  public.set_member_status(
    '10000000-0000-4000-8000-000000000001',
    '44444444-4444-4444-8444-444444444444', 'suspended'),
  true,
  'owner suspends a developer'
);

select is(
  public.set_member_status(
    '10000000-0000-4000-8000-000000000001',
    '44444444-4444-4444-8444-444444444444', 'active'),
  true,
  'owner reactivates the suspended developer'
);

select throws_ok(
  $$ select public.set_member_role(
       '10000000-0000-4000-8000-000000000001',
       '11111111-1111-4111-8111-111111111111', 'viewer') $$,
  '42501',
  NULL,
  'a member cannot change their own role'
);

select throws_ok(
  $$ select public.set_member_role(
       '10000000-0000-4000-8000-000000000001',
       '22222222-2222-4222-8222-222222222222', 'owner') $$,
  '22023',
  NULL,
  'owner cannot be granted through set_member_role'
);

select throws_ok(
  $$ select public.set_member_role(
       '10000000-0000-4000-8000-000000000001',
       '22222222-2222-4222-8222-222222222222', 'overlord') $$,
  '22023',
  NULL,
  'an unknown role is rejected'
);

select throws_ok(
  $$ select public.set_member_status(
       '10000000-0000-4000-8000-000000000001',
       '77777777-7777-4777-8777-777777777777', 'removed') $$,
  '23514',
  NULL,
  'an already-removed member cannot be removed again'
);

-- Act as Bob, now only security_manager: below admin, so refused.
select set_config(
  'request.jwt.claims',
  '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}',
  true
);

select throws_ok(
  $$ select public.set_member_role(
       '10000000-0000-4000-8000-000000000001',
       '55555555-5555-4555-8555-555555555555', 'developer') $$,
  '42501',
  NULL,
  'a security_manager (below admin) cannot administer members'
);

-- Act as Dave, a mere developer in org X (owner of org Y only).
select set_config(
  'request.jwt.claims',
  '{"sub":"44444444-4444-4444-8444-444444444444","role":"authenticated"}',
  true
);

select throws_ok(
  $$ select public.set_member_status(
       '10000000-0000-4000-8000-000000000001',
       '55555555-5555-4555-8555-555555555555', 'suspended') $$,
  '42501',
  NULL,
  'a developer cannot suspend a member'
);

select throws_ok(
  $$ select public.set_member_role(
       '10000000-0000-4000-8000-000000000001',
       '55555555-5555-4555-8555-555555555555', 'developer') $$,
  '42501',
  NULL,
  'ownership of another organisation grants nothing here (cross-tenant)'
);

-- Back as Alice: transfer ownership to Erin.
select set_config(
  'request.jwt.claims',
  '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}',
  true
);

select is(
  public.transfer_ownership(
    '10000000-0000-4000-8000-000000000001',
    '55555555-5555-4555-8555-555555555555'),
  true,
  'owner transfers ownership to an active member'
);

-- Alice is now admin: she can no longer transfer ownership.
select throws_ok(
  $$ select public.transfer_ownership(
       '10000000-0000-4000-8000-000000000001',
       '33333333-3333-4333-8333-333333333333') $$,
  '42501',
  NULL,
  'a former owner (now admin) cannot transfer ownership'
);

-- Act as Erin, the new owner.
select set_config(
  'request.jwt.claims',
  '{"sub":"55555555-5555-4555-8555-555555555555","role":"authenticated"}',
  true
);

select throws_ok(
  $$ select public.set_member_status(
       '10000000-0000-4000-8000-000000000001',
       '55555555-5555-4555-8555-555555555555', 'removed') $$,
  '42501',
  NULL,
  'the owner cannot remove themselves'
);

select is(
  public.set_member_role(
    '10000000-0000-4000-8000-000000000001',
    '11111111-1111-4111-8111-111111111111', 'viewer'),
  true,
  'the new owner demotes the former owner to viewer'
);

reset role;

select results_eq(
  $$ select user_id::text || ' ' || role || '/' || status
       from public.organisation_members
      where org_id = '10000000-0000-4000-8000-000000000001'
      order by user_id $$,
  $$ values
    ('11111111-1111-4111-8111-111111111111 viewer/active'),
    ('22222222-2222-4222-8222-222222222222 security_manager/active'),
    ('33333333-3333-4333-8333-333333333333 security_manager/active'),
    ('44444444-4444-4444-8444-444444444444 developer/active'),
    ('55555555-5555-4555-8555-555555555555 owner/active'),
    ('66666666-6666-4666-8666-666666666666 admin/suspended'),
    ('77777777-7777-4777-8777-777777777777 developer/removed') $$,
  'final role matrix state matches every permitted and refused action'
);

select is(
  (
    select count(*)::int from public.audit_logs
     where org_id = '10000000-0000-4000-8000-000000000001'
       and action = 'organisation.member_role_changed'
  ),
  2,
  'two permitted role changes wrote two audit rows (denials wrote none)'
);

select is(
  (
    select count(*)::int from public.audit_logs
     where org_id = '10000000-0000-4000-8000-000000000001'
       and action = 'organisation.member_suspended'
  ),
  1,
  'the suspension wrote one audit row'
);

select is(
  (
    select count(*)::int from public.audit_logs
     where org_id = '10000000-0000-4000-8000-000000000001'
       and action = 'organisation.member_reactivated'
  ),
  1,
  'the reactivation wrote one audit row'
);

select is(
  (
    select count(*)::int from public.audit_logs
     where org_id = '10000000-0000-4000-8000-000000000001'
       and action = 'organisation.ownership_transferred'
  ),
  1,
  'the ownership transfer wrote one audit row'
);

select * from finish();
rollback;
