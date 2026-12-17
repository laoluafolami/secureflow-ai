# Phase 1 — Auth and profiles: implementation plan

- **Date:** 2026-12-09
- **Scope:** Revision 3.2 §18 Phase 1 only
- **Baseline:** `docs/archive/architecture-review-v3.2.md` (SHA-256 `4717fc73…c8a6bd`), `AGENTS.md`
- **Mode:** Planning only. No implementation, dependency install, deployment, hosted connection or Git state change.

## 1. Exact requirements extracted from Revision 3.2

### 1.1 §18 Phase 1 (authoritative scope)

> **Phase 1 — Auth and profiles**
> Supabase Auth, session lifecycle, `profiles`, protected routes.
> *Acceptance:* sign-in/out; expired/forged token rejected; `dist/` contains no service-role string; profile edit persists.

That is the whole of Phase 1. Sections it references, read in full:

### 1.2 §6 Frontend

- Stack: React, TypeScript, Vite, **TanStack Query, React Router, Zod, Tailwind + Radix, react-hook-form** (React 18 in §6; **ADR 0002 retains React 19**).
- Layout: `app/` (`router.tsx`, `providers.tsx`, `queryClient.ts`, `errorBoundary.tsx`), `features/auth/`, `lib/supabaseClient.ts`, `lib/queries/`, `lib/schemas/`, `routes/`.
- **All Supabase calls live in `lib/queries/`, never inline in components.**
- Query keys are tenant-scoped; **the cache must be cleared on sign-out** (and on org switch, which is Phase 2+).
- Realtime deferred; 15 s polling is adequate.

### 1.3 §7.3–§7.5 Data model and access paths

- `public` is API-exposed; `app` is not. Phase 1 creates no `app` objects.
- `profiles(id → auth.users.id, display_name, avatar_url)` — exactly these three columns are specified.
- Browser traffic goes through PostgREST with the user JWT, so `auth.uid()` is the identity; **RLS is enforced**, no self-check is needed for plain table access.
- A profile write is not listed as an RPC path, so it is an RLS-governed table write, not a `SECURITY DEFINER` function.

### 1.4 §7.7 RLS (non-negotiable rules)

1. `enable row level security` in the **same migration** that creates the table.
2. Every `public` table has RLS **and ≥ 1 policy**; CI asserts it.
3. `USING (true)` is banned outside an enumerated reference-table allowlist.
4. Views must be `security_invoker` (no views planned in Phase 1).
5. pgTAP covers the table.

### 1.5 §5.2 and AGENTS.md §4 — key containment

- The frontend may hold **only** `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` (`sb_publishable_…`); the publishable key maps to role `anon` and is not a JWT.
- The secret key (`sb_secret_…`) must never appear in frontend code or `dist/`.
- CI must assert the only `VITE_` variables are those two and must grep `dist/` for `sb_secret_` and `service_role`.
- §13.3/AGENTS.md §9: CI must assert **`anon` holds no privileges on any `public` table**. `profiles` is the **first** public table, so this assertion stops being vacuous in Phase 1.

### 1.6 §2.1 / AGENTS.md §4 — function count

- Exactly seven Edge Functions; adding an eighth requires written justification. **Phase 1 adds no function**: `ai-assist` and `org-membership` already exist in `config.toml` with `verify_jwt = true`, and neither is implemented in this phase.

### 1.7 §15 — testing obligations that apply now

- Static: `tsc --noEmit`, ESLint, `deno check/lint/fmt` (already wired).
- RLS: pgTAP vs a local Supabase stack.
- AuthN: negative tests for invalid tokens.
- E2E: signup → (Phase 2: personal org) → … ; Phase 1 can only cover sign-in/out and profile edit.
- AGENTS.md §2: tests are required for new functionality; no feature may be claimed working without them.

### 1.8 Explicit non-goals (derived boundaries)

- **No organisations, membership, roles, `app.is_member()`, pgTAP cross-tenant matrix** — those are §18 Phase 2.
- **No personal org on signup** — Phase 2.
- No new Edge Function, no service-role client, no AI, no GitHub integration, no scans.
- No avatar upload/Storage bucket — not specified for Phase 1; `avatar_url` is a plain column.

## 2. Phase 0 dependencies — local status

| Dependency | Status |
|---|---|
| Frontend builds and type-checks (`npm run build`, `typecheck`) | PASS (last run, Phase 0 completion) |
| `npm run check` (lint, typechecks, config, 31 tests, Deno) | PASS (last run) |
| Seven functions with correct `verify_jwt` in `supabase/config.toml` | PASS |
| `_shared` portability check | PASS (only `schema/version.ts` exists) |
| Health migration and `db-health.yml` | Present, byte-identical to §13.3/§13.4 |
| `frontend/package.json` dependencies for Phase 1 | **Absent** — no `@supabase/supabase-js`, React Router, TanStack Query, Zod, test runner |
| Router / providers / `lib/` structure from §6 | **Absent** — `App.tsx` is the Phase 0 placeholder |
| Local Supabase stack | CLI 2.26.9 installed (v3.5.0 available); Docker 29.3.1 installed but **daemon not running** |
| `dist/` secret grep in CI | **Absent** — required by §5.2 and a Phase 1 acceptance criterion |
| `anon` table-privilege assertion | **Absent** — flagged deferred in the Phase 0 audit as “Phase 2”, but `profiles` makes it due now |
| Git commit / remote / GitHub CI | None; CI has never run |

Phase 0’s deliverables that Phase 1 consumes are satisfied locally. The three CI guards above are Phase 1 work, not Phase 0 rework.

## 3. Missing information and genuine blockers

These need a decision or an environment change before the affected task can be completed. Nothing here changes the architecture.

1. **Auth method is unspecified.** §5 shows “sessions, OAuth”, but no provider, and no email/password vs magic-link decision is recorded. External OAuth needs hosted credentials, which the current restrictions forbid.
   *Proposal:* email + password with sign-up, sign-in and sign-out in Phase 1; no external OAuth provider. Local email confirmation behaviour must be made deterministic in `supabase/config.toml` (otherwise the sign-up test depends on Inbucket).
2. **How a `profiles` row is created is unspecified.** Two options:
   - **(a) Client-side idempotent insert** after sign-in, `id = auth.uid()`, allowed by an INSERT policy (`with check (id = (select auth.uid()))`). No `SECURITY DEFINER`, so no conflict with AGENTS.md §4.
   - **(b) `auth.users` AFTER INSERT trigger.** Conventional, but it must be `SECURITY DEFINER`, which conflicts with “every SECURITY DEFINER function must verify tenant membership” — a signup trigger has no tenant. It would require a documented, narrow exception (ADR).
   *Proposal:* (a), because it is testable without a trigger exception and fails closed under RLS. A user with no profile row is handled by the app, not by elevated SQL.
3. **`profiles` read visibility is unspecified.** Phase 1 has no organisations, so there is no legitimate cross-user reader.
   *Proposal:* self-only SELECT/UPDATE/INSERT (`id = auth.uid()`), widened to active org co-members in Phase 2 when membership exists.
4. **Frontend test runner is not installed.** AGENTS.md requires tests; none of Vitest/RTL/jsdom is present.
   *Proposal:* add Vitest + Testing Library + jsdom as frontend dev dependencies (no runtime deps beyond the approved §6 stack).
5. **Docker daemon is not running**, so `supabase start`, `supabase test db` and any real PostgREST auth test cannot execute right now. This is an environment blocker, not a design blocker; the user must start Docker Desktop.
6. **No commit and no remote**, so the “CI green” style evidence remains unprovable; local checks only. The Supabase CLI is also a major version behind (v3.5.0 available). Upgrading is an environment decision, not a project change.
7. **Avatar upload is out of scope** (no Storage bucket in the Phase 1 spec). `avatar_url` is displayed/edited as text or left null. Confirm this reading.

## 4. Proposed implementation breakdown

Ordered, each task independently testable. No task starts before approval.

**T1 — Auth configuration and client seam.**
Add an `[auth]` block to `supabase/config.toml`: local `site_url`/redirect URLs matching Vite’s `http://localhost:5173`, sign-up enabled, deterministic confirmation behaviour. Create `frontend/src/lib/supabaseClient.ts` (publishable key only; throw if the value is missing or starts with `sb_secret_`), type the two `VITE_` vars in `vite-env.d.ts`.
*Test:* config validator still passes with seven functions; a unit test proves a secret-looking key is rejected at construction.

**T2 — `profiles` table, RLS and pgTAP.**
One migration: `public.profiles(id uuid primary key references auth.users(id) on delete cascade, display_name text, avatar_url text)`, `enable row level security`, self-only SELECT/INSERT/UPDATE policies using `(select auth.uid())`, `revoke all from anon`, `grant select, insert, update to authenticated`, length/format checks. Add `supabase/tests/rls/profiles_test.sql`.
*Test:* pgTAP asserts RLS enabled, ≥ 1 policy, `anon` holds no privilege, own-row insert/update/select works, another user’s row is invisible and unwritable.

**T3 — Profile provisioning and queries.**
`frontend/src/lib/queries/profiles.ts` + `lib/schemas/profile.ts` (Zod). Idempotent `ensureProfile()` after a session exists; `getProfile()`; `updateProfile()`. All calls here, none in components (§6).
*Test:* unit tests with a mocked client (insert-once semantics, validation rejects blank/over-long names); integration read-back once the stack runs.

**T4 — Session lifecycle.**
`features/auth/AuthProvider.tsx` + `useAuth()`: `getSession()` on mount, `onAuthStateChange`, `signIn`, `signOut`; clear the TanStack Query cache on `SIGNED_OUT` and on user change; handle the initial loading state without a redirect flash.
*Test:* unit with a mocked client — signed-out state, session restored, sign-out empties session and cache.

**T5 — Router and protected routes.**
`app/router.tsx` + `app/providers.tsx`; public `/sign-in`, protected `/profile`; guard redirects unauthenticated users and returns them to the attempted path after sign-in. State explicitly (in code comment and report) that this guard is UX only — RLS is the security boundary.
*Test:* unit render with a mocked auth state (unauthenticated → redirected; authenticated → page).

**T6 — Sign-in / sign-out and profile edit UI.**
Minimal accessible pages using the §6 stack (react-hook-form + Zod; Tailwind/Radix only if introduced now — otherwise plain CSS consistent with Phase 0). Sign-up form included because §15’s E2E starts at signup.
*Test:* RTL interaction tests for submit, error display and successful edit.

**T7 — Build-output secret guard.**
`scripts/lib/build-secret-checks.mjs` + `scripts/verify-build-secrets.mjs` + `tests/build-secrets.test.mjs`; add the step to `.github/workflows/ci.yml` after the frontend build. Asserts no `sb_secret_`, no `service_role`, and only the two approved `VITE_` names in the built output/config.
*Test:* fixture output containing each forbidden string fails; clean output passes.

**T8 — `anon` privilege assertion.**
The §13.3 query as an executable check (pgTAP assertion or a script run against the local stack), wired into the new database CI job.
*Test:* seeded `grant select … to anon` fixture produces a failure; clean schema produces zero rows.

**T9 — AuthN negative integration tests.**
Script/Deno test against the local stack: no token → 401; forged signature → 401; expired token → 401; valid publishable key + no user → `profiles` returns zero rows (not 200 with data). Requires Docker.
*Test:* the four assertions above.

**T10 — CI database job, docs and full check.**
Add a job that runs `supabase start`, applies migrations, runs pgTAP and T9, then `npm run check` locally. Write `docs/reports/phase-1-implementation.md`; ADR 0003 records the auth-method and profile-provisioning decisions if approved.
*Test:* every script exits 0 locally; CI remains unverified until a commit/remote exists.

Dependency order: T1 → T2 → T3 → T4 → T5 → T6; T7 and T8 independently after T1/T2; T9 after T2 + T4; T10 last.

## 5. Planned files (none created)

- `supabase/config.toml` (auth block only)
- `supabase/migrations/<timestamp>_create_profiles.sql`
- `supabase/tests/rls/profiles_test.sql`
- `frontend/src/lib/{supabaseClient.ts,queries/profiles.ts,schemas/profile.ts}`
- `frontend/src/app/{router.tsx,providers.tsx}`
- `frontend/src/features/auth/*`, `frontend/src/routes/*`
- `frontend/src/{App.tsx,main.tsx,vite-env.d.ts}`, `frontend/package.json`, lockfile
- `frontend/vitest.config.ts` (or Vite `test` block) and frontend test files
- `scripts/{verify-build-secrets.mjs,lib/build-secret-checks.mjs}`, `tests/build-secrets.test.mjs`
- `scripts/` or `supabase/tests/` anon-privilege check; auth negative test
- `.github/workflows/ci.yml`, root `package.json` scripts
- `docs/adr/0003-*.md` (if decisions approved), `docs/reports/phase-1-implementation.md`

## 6. Acceptance tests mapped to §18

| §18 criterion | How it will be proven |
|---|---|
| Sign-in / sign-out | Integration test against local GoTrue + UI test; E2E deferred until a preview build exists |
| Expired token rejected | T9: expired HS256 JWT against PostgREST → 401 |
| Forged token rejected | T9: wrong-signature JWT and no-token request → 401 |
| `dist/` has no service-role string | T7 guard, plus a local build grep; CI step added |
| Profile edit persists | T2/T3: update then select as the same user returns the new value; pgTAP |
| RLS rules (§7.7) | T2 pgTAP: RLS on, ≥ 1 policy, `anon` no privilege, cross-user zero rows |
| Function count still 7 | Existing `npm run verify:supabase` |
| No secret in the browser | T1 rejects `sb_secret_`; T7 scans build output |
| Static quality gates | `npm run check` with the new test scripts added |

Not provable in this phase: GitHub Actions execution (no commit/remote), hosted auth, Playwright E2E against a Netlify preview, and the Phase 2 cross-tenant matrix.

## 7. Confirmation

No implementation was performed. This report is the only file created. No project source, migration, dependency, configuration, deployment, hosted connection or Git state was changed; no architecture decision was altered; the parent repository was not accessed.

**Awaiting approval** of: (1) the auth method, (2) client-side profile provisioning, (3) self-only profile visibility, (4) the new frontend test dependencies, and (5) starting T1.
