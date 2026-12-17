# Phase 2 — P2.0 report (ADR 0003 review and preparation)

- **Date:** 2026-12-10
- **Scope:** documentation only — review the implemented authentication and profile provisioning, and record it as a **proposed** ADR
- **Verdict:** all three decisions attributed to the implementation by the T10 report are confirmed in code and tests. Six items are marked as requiring approval, including the auth method itself and the hosted confirmation policy. No application or database behaviour was changed.
- **Stopped after P2.0.** P2.1 was not started.

## 1. Files inspected

| File | What was checked |
|---|---|
| `AGENTS.md` | §4 security architecture (RLS, `USING (true)` ban, `SECURITY DEFINER` rules, service-role containment), §7 database direction, §8 working rules |
| `docs/archive/architecture-review-v3.2.md` | §5 stack, §7.3–§7.5 data model and access paths, §7.7 RLS rules, §18 Phase 1/Phase 2 scope, test matrix |
| `docs/archive/phase-1-plan.md` | §3 open questions 1–3 (auth method, provisioning, visibility), §4 T1–T10, §6 acceptance mapping |
| `supabase/config.toml` | `[auth]` block, redirect URLs, sign-up and confirmation settings, absence of a password policy block |
| `supabase/migrations/20261209010000_create_public_profiles.sql` | Table definition, RLS enable, revokes/grants, three self-only policies, cascade FK, absence of a DELETE policy |
| `supabase/migrations/20261209000000_create_public_health.sql` | Confirms `public.health()` is the only function and no trigger exists |
| `frontend/src/lib/supabaseClient.ts`, `supabaseConfig.ts` | Publishable key only; secret-prefix rejection |
| `frontend/src/features/auth/AuthProvider.tsx` | `getSession`, `onAuthStateChange`, `signIn`, `signUp`, `signOut`, `ensureProfile` on session, cache clearing, generation guard |
| `frontend/src/features/auth/SignInForm.tsx`, `SignUpForm.tsx`, `authErrorMessage.ts`, `AuthPage.tsx` | Email/password flows, confirmation-required state, error sanitisation |
| `frontend/src/lib/queries/profiles.ts`, `frontend/src/lib/schemas/profile.ts`, `frontend/src/lib/schemas/auth.ts` | Id from `getUser()`, `onConflict: "id"` + `ignoreDuplicates`, upsert-then-read, validation limits |
| `frontend/src/features/profile/ProfileForm.tsx`, `ProfileScreen.tsx` | Separately user-initiated update path via `updateProfile()` + `applyProfile()` |
| `frontend/src/routes/guards.tsx` | Guards documented as UX-only |
| `supabase/tests/rls/profiles_test.sql`, `anon_privileges_test.sql` | 12 + 3 assertions as cited in the ADR |
| `tests/auth-negative.integration.test.mjs` | The four live negative cases |
| `frontend/src/features/auth/AuthProvider.test.tsx`, `SignInForm.test.tsx`, `lib/queries/profiles.test.ts`, `app/router.test.tsx` | Lifecycle, error hygiene, idempotency, guard coverage |
| `docs/reports/phase-1-t10-report.md` | The decision list claimed there, used as the cross-check target |
| `docs/adr/README.md`, `docs/adr/0001-…`, `docs/adr/0002-…` | ADR format and numbering conventions |

## 2. Decisions verified against implementation

### 2.1 Email + password via Supabase Auth — confirmed

- `AuthProvider` exposes exactly `signIn` (`signInWithPassword`), `signUp` and `signOut`; no OAuth, magic link, password reset, email change or MFA code path exists.
- `SignInForm`/`SignUpForm` are email + password only, validated by Zod before the request.
- `supabase/config.toml` enables sign-up with `enable_confirmations = false` and localhost-only redirect URLs.
- The browser client is built with the publishable key and rejects the secret prefix at construction.
- No service-role key appears in frontend code; the build guard passes.

### 2.2 Client-side idempotent provisioning — confirmed, with the duplicate-protection chain verified

- `AuthProvider.loadProfile` calls `ensureProfile()` only when a session exists.
- `ensureProfile()` reads the id from `client.auth.getUser()` — never from arguments, URL or form data.
- The write is `upsert(row, { onConflict: "id", ignoreDuplicates: true })`, followed by a read of the caller's own row. `ignoreDuplicates` maps to `ON CONFLICT (id) DO NOTHING`, so a retry or a lost race cannot error or overwrite.
- `profiles_test.ts` asserts the exact upsert options and that provisioning never issues an update.
- No `create trigger`, no `security definer` and no RPC exists in migrations: the only `public` function is `health()`. This matches the AGENTS.md §4 reasoning that a signup trigger would need a tenant check it cannot perform.

### 2.3 Self-only visibility and access — confirmed

- `profiles.id` is the primary key referencing `auth.users(id) on delete cascade`.
- RLS is enabled in the creating migration.
- `revoke all … from public, anon, authenticated`, then `grant select, insert, update … to authenticated`; no DELETE grant for any role.
- Exactly three policies, all `to authenticated`, all keyed on `(select auth.uid())`; no `USING (true)`.
- pgTAP proves own-row insert/read/update persist, another user's row is invisible, cross-user insert raises `42501`, cross-user update affects 0 rows and leaves the row unchanged, and `anon` holds no privilege.
- T9 additionally proves over HTTP that unauthenticated and forged/expired callers receive `401`, and that the publishable key alone returns no profile rows.

### 2.4 T10 report claims vs reality

| T10 claim | Verified? |
|---|---|
| Email/password authentication | Yes |
| Client-side idempotent profile insertion | Yes |
| Self-only profile visibility | Yes |
| No trigger / no `SECURITY DEFINER` / no service role in the path | Yes |
| ADR 0003 absent | Yes — it did not exist before this task |

## 3. Decisions requiring approval

Recorded in ADR 0003 as **Proposed**; none is asserted as approved.

1. **Email + password as the only auth method.** Architecture §5 mentions "sessions, OAuth" without choosing a provider, so excluding OAuth is an ADR decision, not a baseline reading.
2. **Client-side provisioning instead of a signup trigger.** Implemented as plan §3.2 option (a); plan §3 explicitly listed it as awaiting approval.
3. **Self-only profile visibility.** Implemented as plan §3.3 option; there is no alternative reader in Phase 1.
4. **Hosted confirmation policy.** Local `enable_confirmations = false` is deliberate for deterministic tests; the production value was explicitly left undecided in `config.toml` and is not inferred here.
5. **Server-side password policy.** No `[auth.password]` block exists, so the 8-character minimum and 72-character cap live only in the client schema. The server applies Supabase's default. This is a genuine gap between UI rule and server rule and needs a decision.
6. **Phase 2 widening of profile reads** to active organisation co-members. Not implemented; requires the Phase 2 membership model, `app.is_member()`, the cross-tenant pgTAP matrix and its own policy change.

## 4. Files created or modified

| File | Change |
|---|---|
| `docs/adr/0003-authentication-and-profile-provisioning.md` | **Created** — proposed ADR |
| `docs/adr/README.md` | **Modified** — added the 0003 row with status `Proposed` |
| `docs/reports/phase-2-p2.0-report.md` | **Created** — this report |

No other file was created, modified or deleted. No application code, migration, RLS policy, grant, configuration, dependency or architecture document was touched.

## 5. Tests and inspections performed

| Check | Result |
|---|---|
| `npm run test:db` | PASS — `Files=2, Tests=15` (12 profiles RLS + 3 `anon` guard), exit 0 |
| `npm run test:auth` | PASS — 4 tests, 4 pass, 0 fail, 0 skipped, exit 0 |
| Static inspection of migrations | No trigger, no `SECURITY DEFINER`; grants and policies as described |
| `grep` of `supabase/config.toml` | No password/JWT policy block; confirmation disabled locally |
| ADR format comparison with 0001/0002 | Consistent header, status line, context/decision/consequences structure |

No test suite was changed, and no test was run to justify a code change (there were none).

## 6. Confirmations

**No application functionality or database behaviour was changed.** Only Markdown files were written; the local stack and its data were untouched, and no `supabase db reset`, `supabase stop` or Docker cleanup was run.

**Prohibited actions not taken:**

| Restriction | Status |
|---|---|
| Change application code | Not done |
| Modify database migrations or RLS policies | Not done |
| Change authentication behaviour | Not done |
| Modify Architecture Revision 3.2 | Not done |
| Introduce new dependencies | Not done |
| Invent decisions unsupported by the implementation | Not done — every claim cites a file, test or migration; unsupported areas are marked as requiring approval |
| Begin P2.1 or any Phase 2 implementation | Not done |

## 7. Next step

ADR 0003 awaits review. Once approved, its status should change from `Proposed` to `Accepted`, and the two configuration questions it raises (hosted confirmation policy and a server-side password policy) should be decided before any hosted deployment. Phase 2 tenancy work must not begin until this ADR and those two items are settled.
