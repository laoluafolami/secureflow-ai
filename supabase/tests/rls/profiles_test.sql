begin;

create extension if not exists pgtap with schema extensions;

select plan(12);

-- Fixtures run as the migration owner (RLS bypassed): two users, and a profile
-- for user B so that cross-user reads and writes target a real row.
insert into auth.users (id, email, aud, role, created_at, updated_at)
values
  ('11111111-1111-4111-8111-111111111111', 'profile-a@example.test',
   'authenticated', 'authenticated', now(), now()),
  ('22222222-2222-4222-8222-222222222222', 'profile-b@example.test',
   'authenticated', 'authenticated', now(), now());

insert into public.profiles (id, display_name)
values ('22222222-2222-4222-8222-222222222222', 'Bob');

select has_table('public', 'profiles', 'public.profiles exists');

select ok(
  (select relrowsecurity from pg_class where oid = 'public.profiles'::regclass),
  'row level security is enabled on public.profiles'
);

select cmp_ok(
  (
    select count(*)::int
      from pg_policies
     where schemaname = 'public' and tablename = 'profiles'
  ),
  '>=',
  1,
  'public.profiles has at least one policy'
);

select table_privs_are(
  'public',
  'profiles',
  'anon',
  array[]::text[],
  'anon holds no table privileges on public.profiles'
);

-- Act as user A through the same claims PostgREST supplies.
set local role authenticated;

select set_config(
  'request.jwt.claims',
  '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}',
  true
);

select lives_ok(
  $$ insert into public.profiles (id, display_name)
     values ('11111111-1111-4111-8111-111111111111', 'Alice') $$,
  'authenticated user can insert their own profile'
);

select is(
  (
    select display_name
      from public.profiles
     where id = '11111111-1111-4111-8111-111111111111'
  ),
  'Alice',
  'authenticated user can read their own profile'
);

select lives_ok(
  $$ update public.profiles
        set display_name = 'Alice Updated'
      where id = '11111111-1111-4111-8111-111111111111' $$,
  'authenticated user can update their own profile'
);

select is(
  (
    select display_name
      from public.profiles
     where id = '11111111-1111-4111-8111-111111111111'
  ),
  'Alice Updated',
  'the update persisted'
);

select is(
  (
    select count(*)::int
      from public.profiles
     where id = '22222222-2222-4222-8222-222222222222'
  ),
  0,
  'authenticated user cannot read another user''s profile'
);

select throws_ok(
  $$ insert into public.profiles (id, display_name)
     values ('22222222-2222-4222-8222-222222222222', 'Mallory') $$,
  '42501',
  NULL,
  'inserting another user''s profile is rejected by RLS'
);

-- An UPDATE against another user's row is filtered by the policy's USING
-- clause rather than raising, so assert that no row is affected.
with attempted as (
  update public.profiles
     set display_name = 'Mallory'
   where id = '22222222-2222-4222-8222-222222222222'
  returning id
)
select is(
  (select count(*)::int from attempted),
  0,
  'updating another user''s profile affects no rows'
);

reset role;

select is(
  (
    select display_name
      from public.profiles
     where id = '22222222-2222-4222-8222-222222222222'
  ),
  'Bob',
  'another user''s profile is unchanged'
);

select * from finish();

rollback;
