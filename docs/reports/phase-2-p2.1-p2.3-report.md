# Phase 2 tenancy — P2.1–P2.3 implementation report

Branch: `phase-2-tenancy-continuation` (from `main` at `9be665e`)
Date: 2026-12-13
Plan: `docs/reports/phase-2-tenancy-implementation-plan.md` (Revision 2)

## Scope delivered

The three unblocked database tasks of the Phase 2 tenancy plan. P2.4/P2.5
remain blocked on the owner decision in plan §8.1 and were not started.

### P2.1 — `app` schema and `app.role_rank()`

- `supabase/migrations/20261210000000_create_app_schema_and_role_rank.sql`
  creates the private `app` schema (not exposed via PostgREST; `supabase/
  config.toml` keeps `api.schemas = ["public"]`). `authenticated` receives
  schema USAGE only, so RLS policies can call `app.is_member()`; `anon` and
  PUBLIC receive nothing.
- `app.role_rank(text)` is `immutable`, `security invoker`, pinned
  `search_path = ''`: viewer 1, developer 2, security_manager 3, admin 4,
  owner 5; unknown/null fail closed at 0. Execute is revoked from PUBLIC,
  `anon` and `authenticated` — only the owner-run `app.is_member()` uses it.

### P2.2 — tenancy tables, `app.is_member()`, RLS

- `supabase/migrations/20261210000100_create_tenancy_tables.sql` creates
  `public.organisations` and `public.organisation_members` with the plan's
  status/role vocabularies, slug and name checks, soft delete via
  `deleted_at`, timestamps, and a partial unique index enforcing at most one
  live personal organisation per creator (the DB precondition P2.5 relies on).
- Foreign keys `restrict` hard deletes from memberships/audit, so history
  cannot be cascade-deleted; `organisations.created_by` sets null if the
  creator's auth row is removed.
- `app.is_member(p_org uuid, p_min_role text default 'viewer')` is the single
  canonical definition: `language sql stable security definer`, pinned
  `search_path = ''`, only `active` memberships count, unknown minimum roles
  fail closed via `role_rank`.
- Clients get SELECT only (no direct writes; provisioning/admin RPCs come in
  later tasks). Policies: active members read their non-deleted organisations
  and the membership rows of those organisations — including their own row,
  so the client can resolve role and the switcher can list memberships.

### P2.3 — append-only `public.audit_logs`

- `supabase/migrations/20261210000200_create_public_audit_logs.sql` creates
  the table with `org_id`, `actor_type` (`user`/`system`/`service_role`),
  `actor_id`, `action`, `target_type`, `target_id`, `ip`, `user_agent`,
  `metadata jsonb default '{}'`, `created_at`, and an `(org_id, created_at
  desc)` index.
- SELECT only for `authenticated`, gated by `app.is_member(org_id, 'admin')`
  on a non-deleted organisation. No INSERT/UPDATE/DELETE grants and no write
  policies: append-only from every client role.

### P2.9 (partial) — RLS posture assertion

- `supabase/tests/rls/rls_posture_test.sql` asserts every public table has
  RLS enabled and at least one policy, and every public view is
  `security_invoker`, with negative fixtures proving each query detects a
  violation. It runs under the existing CI `database` job (`supabase test
  db`), which now covers all `supabase/tests/**/*.sql`.

## Tests added

| File | Assertions | Covers |
| --- | --- | --- |
| `supabase/tests/rpc/role_rank_test.sql` | 12 | ranks, fail-closed unknown/null, execute denied to `authenticated`/`anon` |
| `supabase/tests/rls/organisations_test.sql` | 12 | member/cross-tenant/deleted visibility, SELECT-only privileges, write denial |
| `supabase/tests/rls/organisation_members_test.sql` | 18 | all four statuses × `is_member()` and row visibility, cross-tenant zero rows |
| `supabase/tests/rls/audit_logs_test.sql` | 13 | admin-only read, below-admin denial, cross-tenant zero, append-only denial |
| `supabase/tests/rls/rls_posture_test.sql` | 6 | no-RLS / no-policy / non-invoker-view detection with fixtures |

## Verification run for this report

- Local standalone PostgreSQL 19 with a minimal Supabase shim (`auth.users`,
  `auth.uid()` from `request.jwt.claims`, `anon`/`authenticated`/
  `service_role` roles; shim kept outside the repo): fresh database, all five
  migrations applied in order, then every pgTAP suite — **76 assertions, 0
  failures** (including the pre-existing `profiles` and `anon_privileges`
  suites).
- `npm run check`: exit 0 (lint, typechecks, config/health/secrets/client
  tests, frontend suite, Deno check/lint/fmt, build-secrets verification).
- Not run here: the CI `database` job (`supabase start` + `supabase test db`
  + auth negatives) needs the Supabase CLI/Docker, unavailable in this
  workspace. The SQL is plain PostgreSQL against the same role/claims model,
  but the authoritative run is CI on push.

## Next step — decision required (§8.1)

P2.4 (`public.create_organisation()` SECURITY DEFINER RPC) needs the owner
decision on the narrow definer exception: whether the migration owner may be
granted the two specific privileges the RPC requires, under the §8.1
conditions (exact function body reviewed, `search_path = ''`, no client
writable definer path, pgTAP proofs for non-member cross-tenant access and
owner-privilege escalation). P2.5–P2.9 follow from that. No Phase 3+ work has
been started.
