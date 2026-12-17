# Phase 1 — T10 report (CI database job and final verification)

- **Date:** 2026-12-10
- **Task:** T10 of `docs/archive/phase-1-plan.md` — the last Phase 1 task
- **Result:** The database CI job now starts the local stack, applies migrations, runs pgTAP (including the T8 `anon` guard) and the T9 authentication negative tests, and fails on any failure. Every local gate passes. **GitHub Actions has not run remotely**: the repository has no commits and no remote, so no CI result is claimed.
- **Stopped after T10.** Phase 2 was not started.

## 1. Exact T10 requirements (quoted)

From `docs/archive/phase-1-plan.md` §4:

> **T10 — CI database job, docs and full check.**
> Add a job that runs `supabase start`, applies migrations, runs pgTAP and T9, then `npm run check` locally. Write `docs/reports/phase-1-implementation.md`; ADR 0003 records the auth-method and profile-provisioning decisions if approved.
> *Test:* every script exits 0 locally; CI remains unverified until a commit/remote exists.

Task instructions for this step added: verify the database job starts the stack with the supported project configuration, applies migrations, runs pgTAP, executes the T8 assertion and `npm run test:auth`, fails on any required test failure, never silently skips the auth integration tests, and compare the workflow's CLI pin with the local CLI 3.5.0.

The single deliverable report path requested for this step is `docs/reports/phase-1-t10-report.md` (replacing the plan's `phase-1-implementation.md` name), plus the Phase 1 completion checklist.

## 2. Existing CI functionality versus changes made

Preserved unchanged: the `static` job (lint, both typechecks, config validator, all root unit tests, frontend build, build-output secret guard), `secrets-scan`, `secrets-self-test` and `shared-portability`.

Changed, only inside the existing `database` job:

| Before | After |
|---|---|
| Job name "Database migrations, RLS and pgTAP" | "Database migrations, RLS, pgTAP and auth negatives" |
| Supabase CLI `2.26.9` | Supabase CLI `3.5.0` (justified in §5) |
| `supabase start` → `supabase test db` | `supabase start` → `supabase migration up` → `supabase test db` → Node 22 → `npm run test:auth` |
| No Node in the job | `actions/setup-node@v4` (Node 22, matching the `static` job) |
| T9 not executed anywhere in CI | `npm run test:auth`, which fails (never skips) without a reachable stack |
| `timeout-minutes: 20` | unchanged |

Nothing was removed. No other workflow file was touched (`db-health.yml` untouched).

## 3. Files created, modified or deleted

| File | Change |
|---|---|
| `.github/workflows/ci.yml` | **Modified** — database job only (see §2) |
| `docs/reports/phase-1-t10-report.md` | **Created** — this report |

No files deleted. `package.json` and `tests/auth-negative.integration.test.mjs` were unchanged by T10 (they are T9 deliverables). No migration, RLS policy, grant, auth code, frontend code or architecture document was modified.

## 4. CI workflow structure and execution order

Five independent jobs, no `needs:` between them (each is self-contained; running in parallel is correct and preserves existing behaviour):

1. `static` — lint → shared typecheck → frontend typecheck → config validator → unit test suites → frontend build → **build-output secret guard (T7)**.
2. `secrets-scan` — Gitleaks, pinned to an immutable commit.
3. `secrets-self-test` — planted-secret must-fail check for the scanner.
4. `database` — in this order:
   1. Checkout
   2. Set up Supabase CLI 3.5.0
   3. `supabase start` (applies migrations to a fresh volume)
   4. `supabase migration up` (explicit, idempotent migration application)
   5. `supabase test db` (all `supabase/tests/**/*.sql`: profiles RLS matrix **and the T8 `anon` privilege guard**)
   6. Set up Node 22
   7. `npm run test:auth` (T9: no token, forged signature, expired token, publishable key with no user)
5. `shared-portability` — Deno check/lint/fmt.

Within `database`, the ordering enforces the required sequence: stack up → migrations → pgTAP → auth integration tests. `supabase test db` and `npm run test:auth` both exit non-zero on failure, and neither tool is invoked with `|| true`, `continue-on-error` or a skip guard, so a failure fails the job. The auth test also fails loudly when the stack is unreachable, so a broken `supabase start` cannot be mistaken for a pass.

Workflow syntax was validated by parsing the YAML (`js-yaml`, exit 0) and inspecting the parsed structure: jobs `static, secrets-scan, secrets-self-test, database, shared-portability`, with the database step order listed above.

## 5. Supabase CLI version compatibility findings

- Phase 0 pinned `supabase/setup-cli@v1` at **2.26.9**. The local environment is now **3.5.0** (`supabase --version`).
- **Genuine incompatibility.** The T8/T9 period is built on the current API-key model (publishable `sb_publishable_…` / secret `sb_secret_…`). CLI 2.26.9 predates that model: its `supabase status -o env` emits `ANON_KEY` and `SERVICE_ROLE_KEY` but no `PUBLISHABLE_KEY`. `tests/auth-negative.integration.test.mjs` resolves its key from `PUBLISHABLE_KEY`; under 2.26.9 the CI job would fail on missing configuration — correctly, since the test never skips, but the job would be red for the wrong reason.
- **Resolution.** Raised the CI pin to **3.5.0**, the version every Phase 1 database, RLS and auth test was actually verified against, so CI reproduces the developer environment instead of a three-major-versions-old key surface. This is an upgrade, not a downgrade, and it is justified by that incompatibility rather than by preference.
- **Availability confirmed before changing the pin:** `npm view supabase@3.5.0 version` → `3.5.0`; `https://github.com/supabase/cli/releases/tag/v3.5.0` → HTTP 200.
- **Project configuration compatibility.** `supabase/config.toml` is accepted by 3.5.0. It emits one deprecation warning: `auth.email.enable_signup is deprecated and will be removed in v4, use auth.email.enabled instead`. The setting is still honoured in v3.5.0; changing it is a T1 configuration decision, not a CI concern, so it was left alone and is recorded as a limitation (§9).
- **Commands confirmed on 3.5.0 locally:** `supabase start` (stack already running), `supabase migration up` → exit 0, "Local database is up to date", `supabase test db` → PASS, `supabase status -o env` → provides `API_URL`, `PUBLISHABLE_KEY`, `JWT_SECRET`.
- No Docker images, config keys, migrations or Node versions were changed as part of this resolution.

## 6. Commands executed and results

| Command | Exit | Result |
|---|---|---|
| `supabase --version` | 0 | `3.5.0` |
| `npm view supabase@3.5.0 version` | 0 | `3.5.0` |
| `curl -o /dev/null -w '%{http_code}' .../releases/tag/v3.5.0` | 0 | `200` |
| `supabase migration up` | 0 | "Local database is up to date" (idempotent; no reset) |
| `npm run test:db` | 0 | `Files=2, Tests=15`, `Result: PASS` |
| `npm run test:auth` | 0 | `tests 4`, `pass 4`, `fail 0`, `skipped 0` |
| `npm run build:frontend` | 0 | built in 2.02 s; pre-existing >500 kB chunk warning only |
| `npm run verify:build-secrets` | 0 | "Build output clean: no secret key, no service-role reference and only the approved VITE_ variables" |
| `npm run check` | 0 | ESLint, both typechecks, config validator, root suites, **158 frontend tests / 15 files**, Deno check/lint/fmt |
| `npx --yes js-yaml .github/workflows/ci.yml` | 0 | workflow parses; job/step structure verified |
| `git remote -v` / `git log` | — | no remote; branch `master` has no commits |

No `supabase db reset`, `supabase stop` or Docker cleanup was run.

## 7. Test results by area

| Area | Command | Local result |
|---|---|---|
| Database migrations and RLS pgTAP (T2) | `npm run test:db` | PASS — 15 assertions across 2 files |
| `anon` privilege guard (T8) | included above | PASS — 3 assertions |
| Authentication negatives (T9) | `npm run test:auth` | PASS — 4/4, 0 skipped |
| Static checks and unit tests | `npm run check` | PASS — exit 0 |
| Frontend suite | within `check` | 158 passed / 15 files |
| Frontend production build | `npm run build:frontend` | PASS |
| Build-output secret guard (T7) | `npm run verify:build-secrets` | PASS |
| Workflow syntax | YAML parse + structure inspection | PASS |

## 8. Was GitHub Actions executed remotely?

**No.** The repository has no commits (`fatal: your current branch 'master' does not have any commits yet`) and no configured remote. No GitHub repository was created, no remote was added, nothing was committed or pushed. The workflow is therefore **syntactically validated and locally equivalent-verified, but unexecuted in CI**. Whether `supabase/setup-cli@v1` can download 3.5.0 on a GitHub runner, and whether the runner's Docker image pulls fit the 20-minute timeout, remain unproven until CI runs.

## 9. Outstanding issues and limitations

1. **Remote CI never executed** — no commit/remote; the workflow's real behaviour on `ubuntu-latest` is unverified.
2. **CLI 3.5.0 installation on the runner** is verified only by the published release's existence, not by an actual `setup-cli` run.
3. **Job duration risk** — `supabase start` pulls several Docker images; the 20-minute timeout was already in place and is unchanged, but it is untested with the newer CLI image set.
4. **Config deprecation** — `auth.email.enable_signup` warns under CLI v3 and is scheduled for removal in v4. Functionally fine now; a T1-level config edit (to `auth.email.enabled`) would need its own approval and test pass.
5. **ADR 0003 does not exist.** The plan says it records the auth-method and profile-provisioning decisions *if approved*; no approval record exists in the repository, so none was invented. Recommend writing it before Phase 2 begins, since both decisions (email + password, client-side idempotent profile insert, self-only visibility) are already load-bearing.
6. **The plan's `docs/reports/phase-1-implementation.md` was renamed** to this report by the task instruction; if the original filename is required for archival, it can be added as a pointer.
7. **`npm run check` is not a step in the database job.** It was run locally as T10 requires; in CI the `static` job already executes the same underlying commands individually (lint, typechecks, all unit suites, build, secret guard) plus a separate Deno job, and duplicating the frontend suite inside the database job would double runtime without adding coverage. No static check was dropped.

## 10. Prohibited actions — confirmation

| Restriction | Status |
|---|---|
| Preserve Architecture Revision 3.2 | Preserved — no architecture document read was modified |
| Modify approved application functionality unnecessarily | Not done — no application code changed |
| Weaken RLS, grants, authentication or route protections | Not done |
| Service-role credentials in frontend code | Not done — no key added anywhere |
| Unnecessary migrations/RPCs/triggers/Edge Functions | None added |
| Seven-function architecture | Preserved — `npm run verify:supabase` passes inside `check` |
| `supabase db reset` / `stop` / Docker cleanup | Not run |
| Expose or commit `.env.local` values | Not done — `.env.local` never read or printed; stack values consumed in memory only |
| Modify parent Git repository at `C:\Users\laolu` | Not done — no Git state changed anywhere |
| Begin a new product phase | Not done — stopped after T10 |
| Create remote / commit / push | Not done |

## 11. Phase 1 completion checklist (T1–T10)

| Task | Deliverable | Evidence | Local | Remote CI |
|---|---|---|---|---|
| T1 — Auth configuration and client seam | `supabase/config.toml` auth block, `supabaseClient.ts`, publishable-key guard | `tests/supabase-client.test.mjs` in `npm run check` | ✅ Verified | ⬜ Unexecuted |
| T2 — `profiles` table, RLS, pgTAP | Migration + `supabase/tests/rls/profiles_test.sql` | `npm run test:db` — 12 assertions PASS | ✅ Verified | ⬜ Unexecuted |
| T3 — Profile provisioning and queries | `lib/queries/profiles.ts`, Zod schema, mocked tests | `npm run check` (frontend 158 tests) | ✅ Verified | ⬜ Unexecuted |
| T4 — Session lifecycle | `AuthProvider` + tests | `npm run check` | ✅ Verified | ⬜ Unexecuted |
| T5 — Router and protected routes | Guards, router + guard tests | `npm run check` | ✅ Verified | ⬜ Unexecuted |
| T6 — Sign-in/out and profile UI | Auth pages, profile screen + tests | `npm run check`; earlier browser verification of the dashboard/auth flows | ✅ Verified | ⬜ Unexecuted |
| T7 — Build-output secret guard | `scripts/verify-build-secrets.mjs` + tests | `npm run verify:build-secrets` PASS; test step in `static` job | ✅ Verified | ⬜ Unexecuted |
| T8 — `anon` privilege assertion | `supabase/tests/rls/anon_privileges_test.sql` | `npm run test:db` PASS; verified report `phase-1-t8-verification-report.md` | ✅ Verified | ⬜ Unexecuted |
| T9 — AuthN negative integration tests | `tests/auth-negative.integration.test.mjs` | `npm run test:auth` — 4/4 PASS, mutation run proves non-vacuity | ✅ Verified | ⬜ Unexecuted |
| T10 — CI database job and final verification | `.github/workflows/ci.yml`, this report | all local gates exit 0; YAML valid | ✅ Verified (locally) | ⬜ Unexecuted |

Optional documentation gap: ADR 0003 (see §9.5). Phase 1's §18 acceptance criteria — sign-in/out, expired/forged token rejection, no service-role string in `dist/`, profile edit persisting — are all covered by local evidence above; they are not yet proven on a hosted/remote CI run.
