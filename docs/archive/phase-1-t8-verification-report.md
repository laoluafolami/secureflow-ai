# Phase 1 — T8 verification report (`anon` privilege assertion)

- **Date:** 2026-12-10
- **Task:** T8 of `docs/archive/phase-1-plan.md` — verify only, no implementation changes
- **Result:** **T8 is fully satisfied.** No changes recommended as blocking; two non-blocking observations are recorded in §7.
- **Verdict on gaps:** none that require implementation. Nothing was modified.

## 1. Exact T8 requirements (quoted)

From `docs/archive/phase-1-plan.md` §4:

> **T8 — `anon` privilege assertion.**
> The §13.3 query as an executable check (pgTAP assertion or a script run against the local stack), wired into the new database CI job.
> *Test:* seeded `grant select … to anon` fixture produces a failure; clean schema produces zero rows.

Test obligation it discharges, from the same plan §1.5:

> §13.3/AGENTS.md §9: CI must assert **`anon` holds no privileges on any `public` table**. `profiles` is the **first** public table, so this assertion stops being vacuous in Phase 1.

Referenced source query, `docs/archive/architecture-review-v3.2.md` §13.3:

```sql
-- must return zero rows: anon may not SELECT/INSERT/UPDATE/DELETE any public table
select table_schema, table_name, privilege_type
  from information_schema.role_table_grants
 where grantee = 'anon' and table_schema = 'public';
```

The architecture baseline also fixes the enforcement target (§7.7, risk table row 21): `anon` must hold no privileges on **any `public` table**, asserted in CI, and the publishable key's `anon` role must never become a data-leak surface.

## 2. Files inspected

Read-only inspection; nothing edited.

| File | Purpose |
|---|---|
| `docs/archive/phase-1-plan.md` | T8 requirements (§4) and the obligation it discharges (§1.5) |
| `docs/archive/architecture-review-v3.2.md` | §13.3 query text and rationale; risk 21 |
| `supabase/tests/rls/anon_privileges_test.sql` | The T8 executable check (3 pgTAP assertions) |
| `supabase/tests/rls/profiles_test.sql` | Table-level `anon` assertion for `public.profiles` (assertion 4 of 12) |
| `supabase/migrations/20261209010000_create_public_profiles.sql` | Table creation, `enable row level security`, revokes and grants |
| `supabase/migrations/20261209000000_create_public_health.sql` | Confirms the only other public object is a function (no table) |
| `.github/workflows/ci.yml` (lines 163–181) | `database` job: `supabase start` → `supabase test db` |
| `package.json` (line 23) | `"test:db": "supabase test db"` |

## 3. What the implementation actually asserts

`supabase/tests/rls/anon_privileges_test.sql`, inside one rolled-back transaction:

1. **The guard.** Counts `(public table × {SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER})` combinations for which `has_table_privilege('anon', oid, priv)` is true, over `pg_class` where `relkind in ('r','p')` and `nspname = 'public'`, and asserts the count is `0`.
2. **Sensitivity fixture.** Creates `public.anon_grant_fixture`, runs `grant select … to anon`, and asserts the *same predicate* now matches for that table (`ok(...)`).
3. **Reported grant.** Asserts the same fixture contributes at least one matching privilege (`cmp_ok … '>=', 1`).

`supabase/tests/rls/profiles_test.sql` additionally asserts, per table, `table_privs_are('public','profiles','anon', array[]::text[])` — i.e. that `anon` holds an empty privilege set on `profiles` specifically.

### Guard versus the §13.3 query

The implementation is a **superset** of the §13.3 query, not a substitute:

| Aspect | §13.3 query | `anon_privileges_test.sql` |
|---|---|---|
| Direct grants to `anon` | detected | detected |
| Privileges inherited via `PUBLIC` | **missed** (`role_table_grants` lists only named grantees) | detected — `has_table_privilege` is inheritance-aware and the migration revokes from `public` explicitly |
| Privilege set | SELECT/INSERT/UPDATE/DELETE | those four plus TRUNCATE, REFERENCES, TRIGGER |
| Table kinds | all relations in `information_schema` | ordinary and partitioned tables (`r`, `p`) |
| Output | rows for a human | `is(count, 0)` → non-zero exit via pgTAP |

## 4. Requirement-by-requirement findings

| # | T8 / plan requirement | Evidence | Status |
|---|---|---|---|
| 1 | The §13.3 check exists as an executable check | `supabase/tests/rls/anon_privileges_test.sql` (pgTAP, `plan(3)`) | Met |
| 2 | It covers **any** `public` table, not just `profiles` | Query iterates all `pg_class` rows in `public` with `relkind in ('r','p')`; today only `profiles` exists | Met |
| 3 | Clean schema produces zero rows | `information_schema.role_table_grants where grantee='anon'` → **0 rows**; guard count → `0`; suite PASS | Met |
| 4 | Seeded `grant select … to anon` makes the check fail | Fixture inside the file proves the predicate matches; independently, the guard's own query with a seeded `grant select` on a throwaway table returned **7** (Supabase default grants all seven) instead of `0`, so the `is(count, 0)` assertion fails | Met |
| 5 | Wired into the database CI job | `.github/workflows/ci.yml` `database` job runs `supabase start` then `supabase test db`, which executes every `supabase/tests/**/*.sql` file, including this one | Met |
| 6 | Local run path exists | `npm run test:db` → `supabase test db` | Met |
| 7 | `anon` cannot SELECT profile records | `has_table_privilege('anon','public.profiles','SELECT')` → `f`; `set local role anon; select … from public.profiles` → `ERROR: permission denied for table profiles` | Met |
| 8 | `anon` cannot INSERT profile records | `has_table_privilege(…,'INSERT')` → `f`; live `anon` insert → `ERROR: permission denied for table profiles` | Met |
| 9 | `anon` cannot UPDATE profile records | `has_table_privilege(…,'UPDATE')` → `f`; live `anon` update → `ERROR: permission denied for table profiles` | Met |
| 10 | `anon` cannot DELETE profile records | `has_table_privilege(…,'DELETE')` → `f`; live `anon` delete → `ERROR: permission denied for table profiles` | Met |
| 11 | Not merely an application-level test | The check reads PostgreSQL catalogs (`pg_class` ACLs via `has_table_privilege`, `pg_policies`, `table_privs_are`) and the access attempts run as the real `anon` DB role, bypassing PostgREST entirely | Met |
| 12 | Enforced at the privilege layer, not only RLS | `20261209010000_create_public_profiles.sql` runs `revoke all on table public.profiles from public, anon, authenticated` and grants only `select, insert, update` to `authenticated` — so RLS is a second layer, not the only one | Met |
| 13 | No secret/service-role dependency | The assertion needs only the local Postgres connection from the CLI | Met |

Why the defence is layered here: `public.profiles` has RLS enabled with three self-only policies, and `anon` additionally holds zero table privileges. Even a policy mistake cannot expose rows to the publishable key, because the privilege check fails first. That is precisely the ordering the architecture review asks for.

## 5. Commands run and results

Environment: local Supabase stack already running (`127.0.0.1:54321` API, `127.0.0.1:54322` Postgres); Supabase CLI **3.5.0**; **no `supabase db reset`** was performed and no data was changed.

### 5.1 The test suite (`npm run test:db`)

```
psql:.../anon_privileges_test.sql:3: NOTICE:  extension "pgtap" already exists, skipping
supabase/tests/rls/anon_privileges_test.sql .. ok
supabase/tests/rls/profiles_test.sql ......... ok
All tests successful.
Files=2, Tests=15,  1 wallclock secs
Result: PASS
EXIT:0
```

15 assertions total: 3 in `anon_privileges_test.sql`, 12 in `profiles_test.sql`.

### 5.2 The §13.3 query against the live schema

```
 table_schema | table_name | privilege_type
--------------+------------+----------------
(0 rows)
```

### 5.3 Privilege facts for `public.profiles`

```
 anon_select | anon_insert | anon_update | anon_delete | public_select
-------------+-------------+-------------+-------------+---------------
 f           | f           | f           | f           | f
```

### 5.4 Live `anon`-role access attempts (each in its own rolled-back transaction)

```
begin; set local role anon;
insert into public.profiles (id, display_name) values (gen_random_uuid(), 'x');
-- ERROR:  permission denied for table profiles
update public.profiles set display_name = 'x';
-- ERROR:  permission denied for table profiles
delete from public.profiles;
-- ERROR:  permission denied for table profiles
select count(*) from public.profiles;
-- ERROR:  permission denied for table profiles
```

The role switch is confirmed by `select current_user, current_setting('role')` → `anon | anon`.

### 5.5 Guard sensitivity and side-effect check

```
begin;
create table public.t8_guard_probe (id integer);
grant select on table public.t8_guard_probe to anon;
-- guard query (same predicate as the pgTAP file)
 guard_count
-------------
           7
(1 row)
rollback;

 leftover_fixture | leftover_probe
------------------+----------------
                  |
(1 row)

-- §13.3 query after rollback: (0 rows)
-- public tables after rollback: profiles  (only)
```

The seeded grant turns the guard from `0` to `7`, so the `is(…, 0)` assertion genuinely fails on a bad schema; the rollback leaves no fixture table behind.

## 6. Public objects in scope today

`public` contains exactly one table (`profiles`) and one function (`health()`), confirmed by `pg_class` and `pg_proc` inspection. The `health()` function is not a table and is intentionally executable by `anon` (§13.3) because it touches no table and returns only `{ok, db_time, schema_version}`. Neither of these weakens the assertion: the guard's table count is over tables only, and the only table is clean.

## 7. Non-blocking observations (no fix implemented)

1. **Fixture granularity in the pgTAP file.** T8's wording is "seeded `grant select … to anon` fixture produces a failure". The file seeds the grant *after* the zero-assertion and then asserts the **predicate** matches (assertions 2–3), rather than making the suite itself go red. The property T8 cares about — that the check is non-vacuous — is proven both by assertions 2–3 and by §5.5 above, where the exact guard query returned `7` with a seeded grant. A stricter variant (a dedicated fixture run expected to exit non-zero, e.g. a second script invoked with a deliberately broken schema) would prove the exit code end-to-end. Recommended only as future hardening; not a Phase 1 gap.
2. **Scope is tables (and partitioned tables) only.** Sequences, views, materialised views and functions are outside the assertion. This matches §13.3 and the plan exactly ("no privileges on any `public` table"), but it means a future view in `public` would need its own invoker/privilege check when one is introduced. No views exist in Phase 1.

Neither observation changes the verdict: the T8 requirement as written is met.

## 8. T7 / auth / frontend / migration / RLS / CI integrity

| Protected area | Touched? |
|---|---|
| `scripts/lib/build-secret-checks.mjs`, `scripts/verify-build-secrets.mjs`, `tests/build-secrets.test.mjs` (T7) | No |
| `.github/workflows/ci.yml` | No |
| `supabase/migrations/*` | No |
| `supabase/tests/**` | No |
| RLS policies, grants | No — only inspected; probe DDL ran inside rolled-back transactions |
| Auth, frontend, backend application code | No |
| Local database contents | Unchanged — no reset, no committed DDL, no rows added (verified: fixture tables absent, `anon` grants still 0 rows) |

T9 and T10 were not started.

## 9. Confirmation

Exactly one file was created by this task: this report. No other file in the repository was created, modified or deleted, no migration was applied and no database state was altered. The verdict is based on catalog inspection, live `anon`-role access attempts and the project's own pgTAP suite, all run against the already-running local stack.
