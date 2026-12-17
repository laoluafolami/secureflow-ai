begin;

create extension if not exists pgtap with schema extensions;

select plan(3);

-- Guard (architecture §13.3, AGENTS.md §9): `anon` must hold no privileges on
-- any public table. has_table_privilege is inheritance-aware, so a grant made
-- through PUBLIC is detected too, not only a direct grant to `anon`.
select is(
  (
    select count(*)::int
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      cross join (
        values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'),
               ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')
      ) as privilege(privilege_type)
     where n.nspname = 'public'
       and c.relkind in ('r', 'p')
       and has_table_privilege('anon', c.oid, privilege.privilege_type)
  ),
  0,
  'anon holds no table privileges on any public table'
);

-- Prove the guard detects a stray grant. Rolled back with the transaction.
create table public.anon_grant_fixture (id integer);

grant select on table public.anon_grant_fixture to anon;

select ok(
  exists (
    select 1
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      cross join (
        values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'),
               ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')
      ) as privilege(privilege_type)
     where n.nspname = 'public'
       and c.relname = 'anon_grant_fixture'
       and c.relkind in ('r', 'p')
       and privilege.privilege_type = 'SELECT'
       and has_table_privilege('anon', c.oid, privilege.privilege_type)
  ),
  'the guard detects a simulated anon SELECT grant'
);

select cmp_ok(
  (
    select count(*)::int
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      cross join (
        values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'),
               ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')
      ) as privilege(privilege_type)
     where n.nspname = 'public'
       and c.relname = 'anon_grant_fixture'
       and c.relkind in ('r', 'p')
       and has_table_privilege('anon', c.oid, privilege.privilege_type)
  ),
  '>=',
  1,
  'the simulated grant is reported'
);

select * from finish();

rollback;
