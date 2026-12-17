# Phase 0 — Final Acceptance Audit

- **Date:** 2026-12-09
- **Scope:** Phase 0 only (`AGENTS.md`; `docs/archive/architecture-review-v3.2.md` §18)
- **Mode:** Read-only. No project files were changed (except this report), no dependencies installed, no deployments, no hosted connections, no Git state changes.
- **Baseline:** `docs/archive/architecture-review-v3.2.md` SHA-256 `4717fc7337b67d2873f55e584f8cc4fc3622449b4f32396cda36938686c8a6bd`; `docs/architecture-review.md` is byte-identical.

## Verdict

Locally, the Phase 0 implementation conforms. Phase 0 **cannot be signed off yet**: the acceptance criteria “CI green” and “health workflow passes manually / fails on a bad URL” have never executed, because the repository has no commit and no remote, and no hosted Supabase project or secrets exist. In addition, one minor stack deviation and two deferred CI guards were found.

## 1. Baseline and documentation

| Requirement | Result | Evidence / gap |
|---|---|---|
| Approved architecture present and unchanged | PASS | Hash matches the approved Revision 3.2 value. |
| `docs/architecture-review.md` duplicate | PASS | Byte-identical to the archive copy. |
| `AGENTS.md` present | PASS | Present at the repository root. |
| ADR folder and decision record | PASS | `docs/adr/README.md` and `docs/adr/0001-phase-0-workspace-foundation.md`. Only one ADR exists; 0.2–0.4 decisions are recorded in phase reports, not ADRs. §18 requires “ADRs”, which this minimally satisfies. |
| Phase 0 reports retained | PASS | `docs/phase-0.1…`, `docs/phase-0.2…`, `docs/reports/phase-0.3…`, `docs/reports/phase-0.4…`. |

## 2. Workspace and frontend

| Requirement | Result | Evidence / gap |
|---|---|---|
| Required layout: `frontend/`, `supabase/`, `action/`, `conformance/`, `docs/` | PASS | All exist. `action/` and `conformance/` are placeholders (`.gitkeep`), as Phase 0 requires no product code. |
| `netlify.toml` follows §5.1 | PASS | SPA fallback, Node 22, security headers, CSP and asset caching present. CSP allows only the documented local Supabase origin, not a hosted project or wildcard. |
| Preview must not point at production Supabase | NOT VERIFIED | No Netlify site or environment contexts exist; the requirement is documented in `netlify.toml` comments and ADR 0001 but cannot be exercised. |
| `.env.example` with safely named variables only | PASS | Only `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`; no secret key or service-role value. |
| `.gitignore` protects builds and local env files | PASS | Ignores `node_modules/`, `dist/`, `.netlify/`, `.env*` (except the template), Supabase local state. |
| Frontend typecheck and production build | PASS (local) | `tsc --noEmit && vite build` succeeded; 16 modules transformed. Built to a temporary out-directory, so the project build output was not touched. |
| Build output contains no secret string | PASS (local) | No `sb_secret_` or `service_role` in the built assets. |
| Frontend stack matches architecture §6 | **FAIL (minor)** | `frontend/package.json` pins React `^19.3.1`; architecture §6 specifies React 18. Non-blocking for Phase 0 acceptance, but the deviation is undocumented. |

## 3. Supabase configuration

| Requirement | Result | Evidence / gap |
|---|---|---|
| Exactly seven function entries | PASS | `supabase/config.toml` contains exactly the seven approved names; the validator rejects missing and unexpected names. |
| Correct per-function `verify_jwt` | PASS | `false` for `ingest-token`, `ingest-scan`, `github-webhook`, `queue-worker`, `admin-maintenance`; `true` for `ai-assist`, `org-membership`. |
| `app` schema not API-exposed | PASS | `api.schemas = ["public", "graphql_public"]`; validator rejects `app`. |
| Config validated in CI | PASS (local; CI not run) | `npm run verify:supabase` passes; `npm run test:config` = 8 passing tests. The `static` job runs both. |
| No function stubs created for unapproved phases | PASS | Zero `supabase/functions/*/index.ts`; only `_shared/schema/version.ts`. |
| §2.1 CI guard counts `supabase/functions/*/index.ts` and fails above 7 | **FAIL (deferred)** | No such step exists in `.github/workflows/ci.yml`. With zero implementations it is currently vacuous, but the prescribed guard is absent and should land with the first functions (Phase 4). Phase 0’s own “function count asserted at 7” criterion is met by the config validator. |

## 4. Shared TypeScript portability

| Requirement | Result | Evidence / gap |
|---|---|---|
| Compiles under Node (`tsc`, no DOM/Node types) | PASS (local) | `npm run typecheck:shared` succeeded; root `tsconfig.json` sets `types: []`. |
| Compiles/lints/formats under Deno | PASS (local) | `deno check`, `deno lint`, `deno fmt --check` all succeeded on the shared module. |
| CI portability job exists | PASS (static) | `shared-portability` job runs `deno check`, `deno lint`, `deno fmt --check`. |
| Breadth of `_shared` | PASS | Only `schema/version.ts` exists; the claim is limited to what exists. No unportable import is present. |

## 5. CI and secrets scanning

| Requirement | Result | Evidence / gap |
|---|---|---|
| Workflows are syntactically sound | PASS (static) | All four embedded `run:` scripts pass `bash -n`; both workflow files are LF-only. No YAML parser was available locally, so YAML was inspected rather than parsed. |
| Local aggregate check | PASS (local) | `npm run check` exited 0: lint, both typechecks, config validation, 8 config tests, 14 health tests, 9 secrets tests, Deno check/lint/fmt. |
| Gitleaks action pinned immutably | PASS (static) | `gitleaks/gitleaks-action@e0c47f4f8be36e29cdc102c57e68cb5cbf0e8d1e`; no tag/branch reference. |
| Gitleaks logging safe | PASS (static) | PR comments, summaries and SARIF/artifact upload are disabled; `--redact` is used in the self-test. |
| Self-scan detects a planted secret | PASS (local) | Gitleaks 8.30.1: planted synthetic key detected, exit 1, value printed as `REDACTED`; benign directory exit 0. |
| Synthetic secret never committed | PASS | Full key absent from the project; it is assembled from two halves at runtime. |
| Gitleaks jobs execute on GitHub | NOT VERIFIED | Repository has no commit and no remote; neither `secrets-scan` nor `secrets-self-test` has ever run. |
| Custom Gitleaks configuration | PASS | No `.gitleaks.toml`; default ruleset is used and the workflow documents this. Acceptable for Phase 0. |
| `GITLEAKS_LICENSE` availability | NOT VERIFIED | Required only for organisation-owned repositories; not configured or testable here. |
| CI on the deployment Node version | NOT VERIFIED | Local Node is 24.15.0 / npm 11.12.1; CI pins Node 22 and was never executed. |

## 6. Database health

| Requirement | Result | Evidence / gap |
|---|---|---|
| `public.health()` migration matches §13.3 | PASS | Extracted the §13.3 SQL block and compared: byte-identical. SECURITY INVOKER, empty `search_path`, no table access, `revoke all from public`. |
| `db-health.yml` matches §13.4 | PASS | Extracted the §13.4 YAML block and compared: byte-identical. |
| Workflow requirements | PASS (static) | Daily schedule + `workflow_dispatch`, publishable key in `apikey` only, no `Authorization` header, 3 attempts with 20/40 s backoff, structured summary, non-zero exit on failure, transport vs HTTP classification. |
| Health guards | PASS (local) | 14 tests pass, including rejection of `SECURITY DEFINER`, table access, Bearer transport, secret-key use and missing triggers. |
| Success path | PASS (local simulation only) | Executed the exact workflow script against a local mock returning `200 {ok:true}`; exit 0 and a correct step summary. |
| Failure path on bad URL | PASS (local simulation only) | Executed the exact workflow script against an unreachable local URL; exit 1 after 3 transport failures with the correct summary. |
| Real `public.health()` execution against Postgres | NOT VERIFIED | The migration has never been applied; no local Supabase stack or hosted project is configured. |
| Hosted workflow manual run | NOT VERIFIED | No remote, GitHub environment `db-health`, or repository secrets; the workflow has never run. |
| Scheduled workflow verifiability (`gh workflow list --all`) | NOT VERIFIED | No remote exists. |
| CI assertion that `anon` holds no public table privileges | **FAIL (deferred)** | `AGENTS.md` §9 and architecture §13.3 require a CI assertion; no such step exists. Vacuously true today because no tables exist; must land with the first `public` tables (Phase 2). |

## 7. Phase 0 acceptance criteria (§18)

| Criterion | Result | Explanation |
|---|---|---|
| CI green | NOT VERIFIED | No commit or remote; GitHub Actions has never run. Local equivalents pass. |
| `_shared` compiles for Node **and** Deno | PASS (local) / NOT VERIFIED (CI) | Both local checks pass; the CI job is statically correct but unexecuted. |
| Self-scan fails on a planted secret | PASS (local) / NOT VERIFIED (CI) | Gitleaks CLI detects it and redacts; the CI job has never run. |
| Health workflow passes manually and fails on a bad URL | NOT VERIFIED | Local script simulation reproduces both outcomes, but the workflow has not been manually run against a hosted project. |
| Function count asserted at 7 | PASS | Config validator asserts the exact seven entries and their `verify_jwt` values; CI runs it. |
| No application code for later phases | PASS | Only the approved health migration and Phase 0 scaffolding exist. |

## Remaining blockers

1. **No Git commit and no remote.** GitHub Actions cannot run, so “CI green” and the Gitleaks action remain unproven. This is the primary blocker.
2. **No hosted Supabase project, repository secrets, or `db-health` environment.** `public.health()` has never executed, and the workflow has never passed or failed against a real URL.
3. **Node 22 is unverified locally.** All local results are from Node 24.15.0; CI is pinned to Node 22.
4. **Gitleaks action execution and licensing.** The pinned action has never run; organisation-owned repositories require `GITLEAKS_LICENSE`.
5. **Deferred CI guards.** The `index.ts` function-count guard (§2.1) and the `anon` table-privilege assertion (AGENTS.md §9, §13.3) are absent; both become meaningful when functions/tables land (Phases 4 and 2).
6. **Minor stack deviation.** `frontend/package.json` uses React 19.3.1 while architecture §6 specifies React 18.

Phase 1 was not started. No project files other than this report were modified.
