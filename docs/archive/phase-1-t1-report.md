# Phase 1 — T1: Auth configuration and Supabase client

- **Date:** 2026-12-09
- **Scope:** T1 only (`docs/reports/phase-1-plan.md` §4)
- **Status:** Complete locally; hosted/local-stack execution not possible in this environment.

## Files changed

| File | Change |
|---|---|
| `supabase/config.toml` | Added an `[auth]` block (site URL, redirect URLs, sign-up) and `[auth.email]` with confirmations disabled for local use. |
| `frontend/src/lib/supabaseConfig.ts` | New dependency-free validator for the two public env values. |
| `frontend/src/lib/supabaseClient.ts` | New single reusable browser client. |
| `frontend/src/vite-env.d.ts` | Typed `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. |
| `tests/supabase-client.test.mjs` | New tests: valid config, missing URL/key, blank values, secret-key rejection. |
| `package.json` | Added `test:supabase-client`; added it to `check`. |
| `.github/workflows/ci.yml` | Added the guard test step to the `static` job. |
| `frontend/package.json`, `frontend/package-lock.json` | Added `@supabase/supabase-js@^2.120.0` (the only new dependency). |

## What was implemented

- **Auth config:** `site_url = http://localhost:5173`; permitted redirects for `localhost:5173` and `127.0.0.1:5173`, including `/**` paths; email/password sign-up enabled at both `[auth]` and `[auth.email]`; `enable_confirmations = false` for deterministic local dev/testing. A comment states that hosted production confirmation settings are a separate decision and are not inferred from this block. No external OAuth provider, no new function.
- **Client seam:** `resolveSupabaseConfig()` trims and requires both variables, throwing a clear error naming the missing variable but never its value. It rejects any key beginning with the secret-key prefix. The prefix is assembled at runtime so it cannot appear as a literal in the production bundle. `supabaseClient.ts` reads only `import.meta.env`, calls the validator, and exports one `createClient` instance with default session behaviour.
- **No service-role path:** no admin client, no secret key access, no `VITE_` name beyond the two approved ones.

## Tests and results

| Check | Result |
|---|---|
| `npm run test:supabase-client` | PASS — 5/5 tests |
| `npm --prefix frontend run typecheck` | PASS |
| `npm --prefix frontend run build` | PASS — 16 modules, `dist/` produced |
| `grep` of built JS for `sb_secret_` / `service_role` | PASS — no matches (client module is not yet imported by the app) |
| `npm run verify:supabase` | PASS — seven functions, approved `verify_jwt` flags, `app` not exposed |
| `npm run check` | PASS — lint, both typechecks, config validation, 8 + 14 + 9 + 5 tests, Deno check/lint/fmt |

The secret-key test asserts the error message does not contain the rejected synthetic value. Test values are assembled at runtime; no credential-shaped literal was added.

## Outstanding issues

1. **Auth settings are not exercised by a running stack.** Docker Desktop is installed but its daemon is not running, so `supabase start` cannot apply/validate the `[auth]` block. The TOML parses, but CLI acceptance of the auth keys is unverified.
2. **No hosted Supabase connection**, by restriction; hosted confirmation/redirect behaviour remains deliberately undecided.
3. **GitHub Actions has not run** (no commit or remote), so the new CI step is unverified.
4. `.env.local` is intentionally absent; the client throws until the developer supplies local values from `supabase status`.
5. `@supabase/supabase-js` is installed but not yet imported by the app; the build therefore does not exercise its bundle size.

## Restrictions respected

T1 only. No profiles, migrations, auth screens, providers, routes or Edge Functions were created. No service-role client, hosted connection, deployment, or unrelated file change. No architecture decision was altered, Git state was not staged/committed/reset/cleaned, and the parent repository was not accessed.
