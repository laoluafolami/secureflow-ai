begin;

create extension if not exists pgtap with schema extensions;

select plan(6);

-- P2.9 (partial, tenancy scope): the CI assertion that no public table or
-- view lacks RLS. Every public table must have RLS enabled AND at least one
-- policy; every public view must be security_invoker. The fixtures below
-- prove each query actually detects a violation before rolling back.

select is(
  (
    select count(*)::int
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public'
       and c.relkind in ('r', 'p')
       and not c.relrowsecurity
  ),
  0,
  'every public table has row level security enabled'
);

select is(
  (
    select count(*)::int
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public'
       and c.relkind in ('r', 'p')
       and c.relrowsecurity
       and not exists (
         select 1
           from pg_policies p
          where p.schemaname = 'public'
            and p.tablename = c.relname
       )
  ),
  0,
  'every RLS-enabled public table has at least one policy'
);

select is(
  (
    select count(*)::int
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public'
       and c.relkind = 'v'
       and not coalesce(c.reloptions @> array['security_invoker=true'], false)
  ),
  0,
  'every public view is security_invoker'
);

-- Negative fixtures, all rolled back with the transaction.

create table public.rls_posture_unprotected (id integer);

select cmp_ok(
  (
    select count(*)::int
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public'
       and c.relkind in ('r', 'p')
       and not c.relrowsecurity
  ),
  '>=',
  1,
  'the assertion detects a public table without RLS'
);

create table public.rls_posture_policyless (id integer);

alter table public.rls_posture_policyless enable row level security;

select cmp_ok(
  (
    select count(*)::int
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public'
       and c.relkind in ('r', 'p')
       and c.relrowsecurity
       and not exists (
         select 1
           from pg_policies p
          where p.schemaname = 'public'
            and p.tablename = c.relname
       )
  ),
  '>=',
  1,
  'the assertion detects an RLS-enabled table with no policy'
);

create view public.rls_posture_plain_view
  with (security_invoker = false) as
select id from public.rls_posture_policyless;

select cmp_ok(
  (
    select count(*)::int
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public'
       and c.relkind = 'v'
       and not coalesce(c.reloptions @> array['security_invoker=true'], false)
  ),
  '>=',
  1,
  'the assertion detects a public view that is not security_invoker'
);

select * from finish();

rollback;
