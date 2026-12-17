begin;

create extension if not exists pgtap with schema extensions;

select plan(16);

-- Fixtures: two users, no organisations yet (creation is the act under test).
insert into auth.users (id, email, aud, role, created_at, updated_at)
values
  ('11111111-1111-4111-8111-111111111111', 'alice@example.test',
   'authenticated', 'authenticated', now(), now()),
  ('22222222-2222-4222-8222-222222222222', 'bob@example.test',
   'authenticated', 'authenticated', now(), now());

create temp table created_org (id uuid);
create temp table personal_org (id uuid);
create temp table personal_org_2 (id uuid);
grant select, insert on created_org, personal_org, personal_org_2 to authenticated;

select has_function(
  'public', 'create_organisation', array['text', 'boolean'],
  'public.create_organisation(text, boolean) exists'
);

select is(
  has_function_privilege('anon', 'public.create_organisation(text, boolean)', 'EXECUTE'),
  false,
  'anon cannot execute create_organisation'
);

-- Act as Alice.
set local role authenticated;
select set_config(
  'request.jwt.claims',
  '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}',
  true
);

insert into created_org select public.create_organisation('Alice Labs', false);
insert into personal_org select public.ensure_personal_organisation('Alice');
insert into personal_org_2 select public.ensure_personal_organisation('Alice');

select throws_ok(
  $$ select public.create_organisation('   ', false) $$,
  '22023',
  NULL,
  'blank organisation name is rejected'
);

select throws_ok(
  $$ select public.create_organisation(repeat('x', 121), false) $$,
  '22023',
  NULL,
  'over-long organisation name is rejected'
);

-- Act as Bob: he must see none of Alice's organisations.
select set_config(
  'request.jwt.claims',
  '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}',
  true
);

select is(
  (select count(*)::int from public.organisations),
  0,
  'another user sees zero rows for a newly created organisation'
);

select throws_ok(
  $$ select public.delete_organisation((select id from created_org)) $$,
  '42501',
  NULL,
  'a non-member cannot delete an organisation'
);

-- Unauthenticated caller (no sub claim): creation is refused.
select set_config('request.jwt.claims', '{}', true);

select throws_ok(
  $$ select public.create_organisation('Mallory Ltd', false) $$,
  '42501',
  NULL,
  'unauthenticated creation is denied'
);

reset role;

select is(
  (select count(*)::int from public.organisations where id = (select id from created_org)),
  1,
  'creator organisation row exists'
);

select results_eq(
  $$ select role || '/' || status from public.organisation_members
      where org_id = (select id from created_org)
        and user_id = '11111111-1111-4111-8111-111111111111' $$,
  $$ values ('owner/active') $$,
  'creator membership is owner/active, hard-coded by the RPC'
);

select is(
  (
    select count(*)::int from public.organisations
     where id = (select id from personal_org) and created_by = '11111111-1111-4111-8111-111111111111'
       and is_personal
  ),
  1,
  'personal organisation is created for the creator'
);

select is(
  (select id from personal_org_2),
  (select id from personal_org),
  'personal provisioning is idempotent: a repeat call returns the same id'
);

select is(
  (
    select count(*)::int from public.organisations
     where created_by = '11111111-1111-4111-8111-111111111111' and is_personal
  ),
  1,
  'exactly one personal organisation exists after repeated calls'
);

select is(
  (
    select count(*)::int from public.audit_logs
     where org_id = (select id from created_org)
       and action = 'organisation.created' and actor_id = '11111111-1111-4111-8111-111111111111'
  ),
  1,
  'creation writes exactly one audit row'
);

select ok(
  (select slug from public.organisations where id = (select id from created_org))
    ~ '^alice-labs-[0-9a-f]{8}$',
  'slug is name-derived with a random suffix'
);

-- The owner soft-deletes their own organisation through the RPC.
set local role authenticated;
select set_config(
  'request.jwt.claims',
  '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}',
  true
);

select public.delete_organisation((select id from created_org));

select is(
  (select count(*)::int from public.organisations where id = (select id from created_org)),
  0,
  'soft-deleted organisation is invisible to its owner'
);

reset role;

select is(
  (
    select count(*)::int from public.audit_logs
     where org_id = (select id from created_org) and action = 'organisation.deleted'
  ),
  1,
  'soft delete writes an audit row'
);

select * from finish();
rollback;
