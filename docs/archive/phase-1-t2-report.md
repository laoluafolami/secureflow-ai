# Phase 1 — T2: Profiles table, RLS and pgTAP

- **Date:** 2026-12-10 (implementation 2026-12-09; pgTAP execution and test repair 2026-12-10)
- **Scope:** T2 only (`docs/reports/phase-1-plan.md` §4)
- **Status:** Complete. Both pgTAP suites execute and pass against the local Supabase stack; `npm run check` passes.

## 1. Files changed

| File | Change |
|---|---|
| `supabase/migrations/20261209010000_create_public_profiles.sql` | New `public.profiles` table, same-migration RLS, three self-only policies, grants. Unchanged by the test repair. |
| `supabase/tests/rls/profiles_test.sql` | New pgTAP suite. Repaired on 2026-12-10: duplicated tail removed, `plan()` corrected to 12, missing cross-user update assertion restored. |
| `supabase/tests/rls/anon_privileges_test.sql` | New anon table-privilege guard plus a simulated-grant detection test (3 assertions). Unchanged. |
| `package.json` | Added `test:db` (`supabase test db`). Not added to `check`, which must run without Docker. |
| `.github/workflows/ci.yml` | New `database` job: starts the local stack, runs all pgTAP files. |
| `docs/reports/phase-1-t2-report.md` | This report, updated with executed results. |

No schema, migration, policy, grant, dependency or configuration change was made while fixing the tests.

## 2. What was implemented

- **Table:** exactly `id uuid primary key references auth.users(id) on delete cascade`, `display_name text`, `avatar_url text`. No extra columns, no timestamp, no trigger, no function.
- **RLS:** enabled in the creating migration. Policies `profiles_select_own`, `profiles_insert_own`, `profiles_update_own`, all `to authenticated`, using `(select auth.uid())`; INSERT/UPDATE also use it in `with check`. No DELETE policy.
- **Privileges:** `revoke all ... from public, anon, authenticated`, then `grant select, insert, update ... to authenticated`. `anon` holds no table privileges and DELETE is unavailable to every application role.
- **Profiles pgTAP (12 assertions):** fixtures create two `auth.users` rows as the migration owner plus a profile for user B. The suite switches to `set local role authenticated` with `request.jwt.claims = {"sub":"…","role":"authenticated"}` — the claim pair GoTrue/PostgREST supplies — and asserts:
  1. `public.profiles` exists (`has_table`);
  2. RLS is enabled (`pg_class.relrowsecurity`);
  3. at least one policy exists (`pg_policies`);
  4. `anon` holds no table privileges (`table_privs_are`);
  5. own-profile insert succeeds (`lives_ok`);
  6. own profile is readable and equals `'Alice'`;
  7. own-profile update succeeds (`lives_ok`);
  8. the update persisted (`'Alice Updated'`);
  9. another user's profile is invisible (row count 0);
  10. inserting another user's id is rejected with `42501` (`throws_ok`), proving the INSERT `with check` fails closed;
  11. updating another user's row affects zero rows (a top-level data-modifying CTE asserting `count(*) = 0`), proving the UPDATE `USING` clause filters the row;
  12. after `reset role`, B's row is still `'Bob'`, proving no write reached it.
- **Anon guard (3 assertions):** one inheritance-aware query over `pg_class`/`has_table_privilege` covering SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES and TRIGGER on every `public` table. It asserts zero rows, creates a throwaway public table, grants SELECT to `anon`, and proves the same query reports it. Everything is rolled back.
- **CI wiring:** the new `database` job runs `supabase start` and `supabase test db`; the CLI discovers `supabase/tests/**/*.sql`, so both files run. No hosted connection.

### 2.1 Test repair (2026-12-10)

**Root cause.** Earlier manual edits left two defects in `profiles_test.sql`:

1. **Duplicated tail.** A second `reset role; select is(…); select * from finish(); rollback;` block had been appended after the first `finish()`/`rollback`. The first `finish()` consumed the declared plan of 11, so the trailing 12th assertion executed with no plan remaining: `You tried to run a test without a plan! Gotta have a plan` at line 131.
2. **Plan/assertion drift.** The declared `plan(11)` matched neither the duplicated file nor the intended test set, and the cross-user *update* assertion was absent — nothing verified that user A cannot modify user B's row.

**Fix.** Deleted the stray post-`rollback` block, leaving one `finish()`/`rollback` pair; restored the update-prevention assertion as a top-level CTE (`with attempted as (update … returning id) select is((select count(*)::int from attempted), 0, …)`), because RLS filters the row rather than raising an error; updated `plan(11)` → `plan(12)`.

## 3. Tests and results

| Check | Result |
|---|---|
| `npm run test:db` | **PASS** — `Files=2, Tests=15`, `All tests successful`; profiles 12/12, anon 3/3 |
| `npm run check` | **PASS** — exit 0: lint, both typechecks, config verification, 8 + 14 + 9 + 5 Node tests, Deno check/lint/fmt |
| pgTAP assertion count vs `plan()` | PASS — profiles 12/12, anon 3/3 |
| Migration forbidden constructs (`SECURITY DEFINER`, trigger, DELETE policy) | PASS (static) — none present |
| Migration columns | PASS (static) — exactly the three required |

Earlier status corrected: the previous version of this report stated that pgTAP had never run against PostgreSQL and that the suites were runtime-unvalidated. They have now executed against the local Supabase stack (`supabase test db`, CLI 3.5.0, target `127.0.0.1:54322`), and the signatures and fixtures work as written.

## 4. Outstanding limitations

1. **CI not run.** No commit/remote exists, so the `database` job is unverified on GitHub.
2. **CLI version mismatch.** The `database` job pins Supabase CLI `2.26.9`, while the local CLI is `3.5.0`. The suites pass on 3.5.0; parity on the pinned CI version is unverified. Aligning the pin is a separate environment/CI decision, not part of this repair.
3. **Local stack required.** `npm run test:db`, and therefore the pgTAP evidence, needs Docker plus `supabase start`.
4. **Phase 2 widening.** `profiles` reads are self-only now; when organisations land, SELECT must be widened to active co-members deliberately, not by relaxing the self-check.
5. No frontend profile queries or UI, as T2's scope requires.

## 5. Restrictions respected

T2 only; T3 was not started. No schema, migration, RLS policy, grant, dependency or configuration change. No profile queries or frontend UI, auth providers, routes, Edge Functions, organisations or membership, `SECURITY DEFINER`, hosted connection or deployment, architecture change, or Git staging/commit/reset. No security assertion was weakened, skipped or removed; the anon-privilege, RLS-enabled and cross-user checks are all intact and passing.
