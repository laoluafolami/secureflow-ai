# Phase 0.3 Report — Database Health Function and Workflow

**Status:** complete, awaiting approval. **Date:** 2026-12-09.
**Baseline:** Revision 3.2 §13.3 (RPC), §13.4 (workflow).

## 1. Files created or modified

- `supabase/migrations/20261209000000_create_public_health.sql` — new
- `.github/workflows/db-health.yml` — new
- `scripts/lib/health-check-checks.mjs` — new static guards
- `tests/health-check.test.mjs` — new tests
- `package.json` — added `test:health`, included it in `check`
- `.github/workflows/ci.yml` — added the health-guard test step
- `docs/reports/phase-0.3-report.md` — this report

## 2. What was implemented

- `public.health()` exactly as spec: SQL, `security invoker`, empty `search_path`,
  returns `{ok, db_time, schema_version}`, no table access, `revoke all from public`,
  `grant execute to anon, authenticated`. The file diffs byte-identically against §13.3.
- `.github/workflows/db-health.yml` copied exactly from §13.4 (verified byte-for-byte):
  daily schedule plus `workflow_dispatch`, secrets via `env:`, publishable key only in the
  `apikey` header, `sb_publishable_` prefix check, three attempts with 20 s/40 s backoff,
  curl exit status and HTTP status classified separately, timestamp/project/result logging,
  job summary, and `exit 1` on failure.
- Guards in `scripts/lib/health-check-checks.mjs` assert these invariants statically
  (invoker rights, empty search path, no table access, grants; no `Authorization`,
  `sb_secret_`, `?apikey=`, or `|| echo "000"`; retries, backoff, summary, non-zero exit).

## 3. Checks run and results

| Check | Result |
|---|---|
| `diff` migration vs §13.3 | identical |
| `diff` workflow vs §13.4 | identical |
| `js-yaml` parse of `db-health.yml` | pass |
| `bash -n` on workflow run block (114 lines) | pass |
| `npm run test:health` | 14/14 pass (2 real-file, 12 mutation negatives) |
| `npm run test:config` | 8/8 pass |
| `npm run check` | exit 0 (lint, typechecks, both test suites, Deno) |
| Prohibited-artifact scan | no function implementations, no secret-key references, nothing staged |

## 4. Outstanding issues and limitations

- The hosted workflow has **not run**: no remote, no GitHub secrets, no hosted Supabase
  project. CI remains unproven on GitHub.
- The SQL has **not been executed** against Postgres; the Supabase CLI and local stack were
  deliberately not installed or started, so the migration is syntax-reviewed only.
- The migration filename timestamp is a local choice; Revision 3.2 does not prescribe one.
- `environment: db-health` (from the spec) requires that environment and its secrets to be
  created before the first run.
- Schedule verifiability via `gh workflow list --all` requires a remote; not possible yet.
- Health monitoring mitigates but does not guarantee prevention of Free-plan pausing.

## 5. Restrictions respected

No auth, application tables, Edge Functions or stubs; no deployment or hosted connection;
no real credentials or secrets; no raw-envelope storage or `queue-backstop.yml`; no
architecture or unrelated file changes (hashes unchanged, `4717fc73…`); nothing staged,
committed, reset or cleaned; parent repository not accessed. Phase 0.4 not started.
