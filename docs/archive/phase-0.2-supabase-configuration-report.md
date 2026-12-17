# SecureFlow AI — Phase 0.2 Completion Report

> **Status:** Phase 0.2 Supabase configuration complete; awaiting approval for Phase 0.3.
> **Architecture:** `docs/archive/architecture-review-v3.2.md` (Revision 3.2, §2.1, §7.1, §7.3).
> **Project instructions:** `AGENTS.md`.
> **Date:** 2026-12-09.

---

## 1. Files created or modified

| File | Change |
|---|---|
| `supabase/config.toml` | **New** — project settings, API schemas, seven function entries |
| `scripts/lib/supabase-config.mjs` | **New** — approved baseline + pure validation function |
| `scripts/verify-supabase-config.mjs` | **New** — CLI validator (exit 1 on any violation) |
| `tests/supabase-config.test.mjs` | **New** — 8 `node:test` cases |
| `tests/fixtures/supabase/valid.toml` | **New** — positive fixture |
| `tests/fixtures/supabase/missing-function.toml` | **New** — negative fixture |
| `tests/fixtures/supabase/unexpected-function.toml` | **New** — negative fixture |
| `tests/fixtures/supabase/wrong-jwt.toml` | **New** — negative fixture |
| `tests/fixtures/supabase/missing-jwt.toml` | **New** — negative fixture |
| `tests/fixtures/supabase/app-schema.toml` | **New** — negative fixture |
| `package.json` | Added `verify:supabase`, `test:config`; both wired into `check`; added `smol-toml` devDependency |
| `package-lock.json` | Updated lockfile |
| `.github/workflows/ci.yml` | Added two steps to the `static` job |

`smol-toml@1.9.1` (140 KB unpacked, no transitive dependencies) is the only new
dependency — a small parser rather than a hand-written one, per the instruction not to add
a large dependency just to inspect one configuration file.

Existing files were inspected before modification: `supabase/` contained only
`functions/_shared/schema/version.ts`; there was no prior `config.toml` to overwrite. No
file was overwritten.

## 2. Configured functions

| Function | `verify_jwt` |
|---|---|
| `ingest-token` | `false` |
| `ingest-scan` | `false` |
| `github-webhook` | `false` |
| `queue-worker` | `false` |
| `admin-maintenance` | `false` |
| `ai-assist` | `true` |
| `org-membership` | `true` |

Other configuration:

- `project_id = "secureflow-ai"`.
- `api.schemas = ["public", "graphql_public"]`; `app` is absent, with an inline comment
  stating it must never be exposed through PostgREST (§7.3).
- Local ports follow the CLI defaults (API 54321, DB 54322, shadow 54320, Studio 54323);
  54321 matches the CSP origin already committed in `netlify.toml`.
- No credentials, secrets or service-role keys; nothing beyond local project settings and
  the function flags.

## 3. How the configuration validation works

- `EXPECTED_FUNCTIONS` in `scripts/lib/supabase-config.mjs` is a frozen single source of
  truth mapping each approved function name to its required boolean.
- `validateSupabaseConfig(parsed)` returns a list of human-readable errors:
  - **Presence** — every expected function must exist under `[functions.<name>]`.
  - **No extras** — any other `[functions.*]` entry is rejected. This is set equality, not
    a `>= 7` count, so an eighth function fails even if all seven are present.
  - **Exact JWT values** — a non-boolean, a missing `verify_jwt`, or an inverted value
    fails and names the function plus the expected value.
  - **`app` isolation** — `api.schemas` must be an array and must not contain `app`.
- `scripts/verify-supabase-config.mjs` reads `supabase/config.toml` (or a path argument),
  parses it with `smol-toml`, prints every violation and exits `1`; valid input exits `0`.
- ESLint covers the new `.mjs` files, so style or syntax errors fail the same pipeline.

## 4. Test results, including negative tests

`npm run test:config` — **8/8 pass, 0 fail**:

| Case | Result |
|---|---|
| Real `supabase/config.toml` is valid | pass (0 errors) |
| Correct fixture passes | pass |
| Missing `ai-assist` | fails — `missing function entry: ai-assist` |
| Unexpected `preview-worker` | fails — `unexpected function entry: preview-worker` |
| Inverted JWT (`ingest-token` true, `ai-assist` false) | fails — both named |
| Missing `verify_jwt` on `queue-worker` | fails — `verify_jwt must be a boolean (found missing)` |
| `app` in `api.schemas` | fails — `app schema must not be exposed in api.schemas` |
| No `[functions]` table | fails — `functions is missing` |

CLI negative runs were also executed directly against fixtures:

```
missing-function  -> exit 1  missing function entry: ai-assist
wrong-jwt         -> exit 1  ingest-token: verify_jwt must be false (found true)
                             ai-assist: verify_jwt must be true (found false)
unexpected-function -> exit 1  unexpected function entry: preview-worker
app-schema        -> exit 1  app schema must not be exposed in api.schemas
```

The real configuration printed a success line and exited `0`. The project configuration was
never modified during testing; every negative case is a separate fixture, so the real file
cannot be corrupted by the tests.

## 5. Existing CI checks and their results

`npm run check` — **pass, exit 0**, covering, in order: ESLint, shared `tsc`, frontend
`tsc`, `verify:supabase`, `test:config`, `deno check`, `deno lint`, `deno fmt --check`.

The CI workflow keeps its two jobs and now runs `verify:supabase` and `test:config` in the
`static` job between the frontend typecheck and the build. `ci.yml` still parses as YAML.
The Deno portability job is unchanged.

Limitation: the workflow has **not run on GitHub** (the repository has no commits or
remote), so CI is not claimed green — only the identical commands were run locally.

## 6. Confirmation that no prohibited implementation was introduced

- No Edge Function implementations, no `index.ts` files, and no seven empty stubs.
- No migrations, no SQL, no database tables.
- No authentication logic.
- No deployment and no connection to a hosted Supabase project; the Supabase CLI and local
  stack were not started.
- No secrets, service-role keys or real credentials anywhere in `supabase/`, `scripts/` or
  `tests/`.
- No raw-envelope storage and no `queue-backstop.yml`.
- Both architecture documents are unchanged
  (`4717fc7337b67d2873f55e584f8cc4fc3622449b4f32396cda36938686c8a6bd`).
- Nothing was staged, committed, reset or cleaned (`git diff --cached` is empty); the
  parent repository was not accessed.

## 7. Unresolved issues

1. **The Supabase CLI was not run.** It is not installed, and `supabase start` would pull
   containers and is outside Phase 0.2. The file is validated by our parser and rule set,
   not by the official CLI's schema. A CLI-level validation belongs with the first
   local-stack task.
2. **Node version skew.** CI and Netlify pin Node 22; local verification ran on Node
   24.15.0. The checks use only stable Node APIs (`node:test`, `node:fs`), but parity on 22
   is unconfirmed locally.
3. **`graphql_public` remains exposed** because it is the Supabase API default and nothing
   in the architecture uses GraphQL. If GraphQL is deliberately not wanted, removing it is
   a one-line change plus one validator expectation — raised here rather than assumed.

## 8. Stopping point

Phase 0.2 is complete. Phase 0.3 has not been started.
