begin;

create extension if not exists pgtap with schema extensions;

select plan(12);

-- P2.1: the private app schema exists and role_rank() is the canonical,
-- fail-closed ordering. Client roles cannot execute it directly; only the
-- SECURITY DEFINER app.is_member() runs it, as the function owner.

select ok(
  exists (select 1 from pg_namespace where nspname = 'app'),
  'app schema exists'
);

select is(app.role_rank('viewer'), 1, 'viewer ranks 1');
select is(app.role_rank('developer'), 2, 'developer ranks 2');
select is(app.role_rank('security_manager'), 3, 'security_manager ranks 3');
select is(app.role_rank('admin'), 4, 'admin ranks 4');
select is(app.role_rank('owner'), 5, 'owner ranks 5');
select is(app.role_rank('overlord'), null, 'unknown role fails closed at null rank');
select is(app.role_rank(null), null, 'null role fails closed at null rank');

select is(
  has_function_privilege('authenticated', 'app.role_rank(text)', 'EXECUTE'),
  false,
  'authenticated cannot execute app.role_rank directly'
);

select is(
  has_function_privilege('anon', 'app.role_rank(text)', 'EXECUTE'),
  false,
  'anon cannot execute app.role_rank directly'
);

set local role authenticated;

select throws_ok(
  $$ select app.role_rank('owner') $$,
  '42501',
  NULL,
  'authenticated probing role_rank is denied'
);

reset role;

set local role anon;

select throws_ok(
  $$ select app.role_rank('owner') $$,
  '42501',
  NULL,
  'anon probing role_rank is denied'
);

reset role;

select * from finish();

rollback;
