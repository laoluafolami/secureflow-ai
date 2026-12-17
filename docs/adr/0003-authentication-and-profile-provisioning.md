# ADR 0003 — Authentication and profile provisioning

- **Status:** **Accepted** — 2026-12-10, for Decisions 1–3. Decisions 4–5 are **Deferred** with named resolution points.
- **Date:** 2026-12-10 (proposed and accepted the same day)
- **Phase:** 1 (auth and profiles), recorded before Phase 2 begins
- **Architecture:** `docs/archive/architecture-review-v3.2.md` §7.3–§7.5, §7.7, §18 Phase 1; `AGENTS.md` §4, §5
- **Supersedes:** none
- **Related:** plan `docs/archive/phase-1-plan.md` §3 (open questions 1–3), §4 T1–T6; reports `phase-1-t8-verification-report.md`, `phase-1-t9-report.md`, `phase-1-t10-report.md`

## Context

Architecture Revision 3.2 fixes the stack — Supabase Auth, Supabase PostgreSQL, RLS, PostgREST — but deliberately does not specify:

1. **which authentication method** to use (the review mentions "sessions, OAuth" without choosing a provider);
2. **how a `public.profiles` row is created** when a user signs up;
3. **who may read a profile** while no organisations exist.

The Phase 1 plan proposed answers to all three (§3.1–§3.3) and flagged them as awaiting approval. Phase 1 then implemented those proposals across T1–T6, and T10 recorded that ADR 0003 was still missing. This ADR documents what was actually built, verified against the code and tests rather than against the plan's intentions.

Nothing in this ADR changes application code, migrations, RLS or authentication behaviour.

## Decision history

| Date | Event |
|---|---|
| 2026-12-10 | Recorded as **Proposed** after reviewing the P2.0 implementation evidence. Six items were listed as needing an explicit decision. |
| 2026-12-10 | Project owner **accepted Decisions 1–3** as implemented. Decisions 4 (hosted email confirmation) and 5 (server-side password policy) were **deferred** to their stated resolution points. |

The analysis that led to the proposal is retained below unchanged; only the status lines, the deferred section and the closing status table were updated to record the owner's decision.

## Decision 1 — Authentication method: email + password through Supabase Auth

**Status:** **Accepted** — 2026-12-10. Email and password via Supabase Auth for the initial release. OAuth and other authentication methods are outside the current scope and may be considered later.

The earlier proposal noted that architecture §5 names OAuth as a possibility without selecting a provider, so excluding it is a decision of this ADR rather than a reading of the baseline. The owner has now made that decision explicitly.

What exists:

- Supabase Auth (GoTrue) issues and refreshes sessions; the SPA never mints tokens.
- Sign-up (`supabase.auth.signUp`), sign-in (`signInWithPassword`) and sign-out (`signOut`) are the only authentication operations. There is no OAuth provider, no magic link, no password reset, no email change and no MFA flow.
- `signUp` distinguishes the two valid outcomes: a session (account usable immediately) and no session (email confirmation required, surfaced as an explicit "check your inbox" state rather than a fabricated sign-in).
- Input is validated client-side by Zod (`signInSchema`, `signUpSchema`: valid email, password 8–72 characters, confirmation match) before a request is made. These are UX checks only; the server performs its own validation.
- Auth failures are mapped to fixed user-facing copy in `authErrorMessage.ts`; raw provider messages are never rendered. `AuthProvider` exposes only `status`, `session`, `user`, `profile` and safe error text.
- The browser holds exactly one Supabase client, constructed with `VITE_SUPABASE_PUBLISHABLE_KEY` (`sb_publishable_…`), which maps to the `anon` role. `resolveSupabaseConfig` refuses a value starting with the secret-key prefix. No service-role key exists in frontend code or build output (T7 guard).

**Locally configured behaviour** (`supabase/config.toml`): sign-up enabled, `enable_confirmations = false`, site and redirect URLs limited to `http://localhost:5173` / `127.0.0.1:5173`. Confirmation is disabled so sign-up is deterministic in local development and tests.

**Not part of this acceptance:** the hosted/production policy for email confirmation (Decision 4) and the server-side password policy (Decision 5), both deferred below. No `[auth.password]` block exists, so the only 8-character minimum is in the client schema; the server applies Supabase's default. Production settings were deliberately not inferred from the local block.

## Decision 2 — Profile provisioning: client-side, idempotent, no trigger

**Status:** **Accepted** — 2026-12-10. Provisioning stays client-side and idempotent through the existing `ensureProfile()` flow. No Auth database trigger and no `SECURITY DEFINER` provisioning function may be introduced.

This was plan §3.2 option (a); the alternative (an `auth.users` AFTER INSERT trigger) was rejected because it would require `SECURITY DEFINER`, which AGENTS.md §4 restricts to functions that verify tenant membership — a signup trigger has no tenant to verify.

What exists:

- `AuthProvider` calls `ensureProfile()` whenever a session becomes available (initial `getSession()` or a `SIGNED_IN` event), and only then.
- `ensureProfile()` takes the user id from `client.auth.getUser()`, never from a caller-supplied value or the URL.
- Creation is a PostgREST upsert: `upsert({ id }, { onConflict: "id", ignoreDuplicates: true })`, i.e. `INSERT … ON CONFLICT (id) DO NOTHING`, followed by a read of the caller's own row.
- A profile is **never** updated by provisioning; `updateProfile()` is a separate, user-initiated path used by the profile form.
- There is no `auth.users` trigger, no `SECURITY DEFINER` function and no RPC: `supabase/migrations/` contains no `create trigger` or `security definer`. The only function in `public` is `health()`.

**Duplicate-creation protection** is layered:

1. `profiles.id` is the primary key, so a duplicate row is impossible at the storage layer.
2. `ON CONFLICT (id) DO NOTHING` makes a repeated or concurrent call a no-op rather than an error; the loser of a race reads the winner's row.
3. The INSERT policy's `WITH CHECK (id = (select auth.uid()))` means the database itself refuses a row for any other user; no client bug can create someone else's profile.
4. Provisioning is idempotent by construction: calling it twice produces one row, and a test asserts both calls use `ignoreDuplicates` and that no update is issued.

**Trade-off accepted:** a user whose browser never runs the app has no `profiles` row until first load. The application handles "no profile yet" as a normal state (create it), and the failure mode is closed: without a row the app shows an error, and RLS grants nothing extra. No elevated SQL compensates.

## Decision 3 — Profile visibility and access: self-only in Phase 1

**Status:** **Accepted** — 2026-12-10, for Phase 1 self-only access. Organisation-based profile visibility must be introduced only through the approved organisation membership model and tested RLS policies.

The migration `20261209010000_create_public_profiles.sql`:

- creates `public.profiles(id uuid primary key references auth.users(id) on delete cascade, display_name text, avatar_url text)`;
- enables RLS in the same migration that creates the table;
- replaces Supabase's default grants with `revoke all … from public, anon, authenticated` and `grant select, insert, update … to authenticated` — so `anon` holds no privilege and no role may delete;
- defines exactly three policies, all `to authenticated`, all keyed on `(select auth.uid())`:
  - `profiles_select_own` — `using (id = (select auth.uid()))`
  - `profiles_insert_own` — `with check (id = (select auth.uid()))`
  - `profiles_update_own` — `using` and `with check` both `id = (select auth.uid())`
- has **no DELETE policy and no DELETE grant**: a profile disappears only through the `on delete cascade` from `auth.users`.

Consequences: one user cannot read, create, update or delete another user's profile; profile rows are not enumerable; `anon` (the publishable key) cannot touch the table at all. `avatar_url` is plain text — there is no Storage bucket or upload path in Phase 1.

**Before Phase 2:** widening SELECT to active organisation co-members is not authorised by this ADR. It is a real change to the security boundary and must arrive only with the approved organisation membership model, `app.is_member()`, the cross-tenant pgTAP matrix and an updated, tested policy — not as an incidental edit.

## Security boundaries and the tests that prove them

| Boundary | Mechanism | Evidence |
|---|---|---|
| Row access | RLS policies, self-only, no `USING (true)` | pgTAP `supabase/tests/rls/profiles_test.sql` — 12 assertions: RLS enabled, ≥1 policy, own insert/read/update works and persists, another user's row is invisible, cross-user insert raises `42501`, cross-user update affects 0 rows and leaves the row unchanged |
| `anon` privileges | No grants to `anon` or `PUBLIC` | pgTAP `anon_privileges_test.sql` — 3 assertions (T8), plus `table_privs_are(...,'anon', [])`; independently verified live (`401`/`42501` for every operation) |
| Token validation | Platform JWT verification at PostgREST | T9 `tests/auth-negative.integration.test.mjs` — live: no token → 401, forged signature → 401, expired token → 401, publishable key with no user → no profile rows |
| Route guards | UX only, never the security boundary | `guards.tsx` (documented in code), `router.test.tsx` (mocked) |
| Session lifecycle | Single owner (`AuthProvider`); cache cleared on sign-out and user change; stale results discarded by generation guard | `AuthProvider.test.tsx` (mocked) |
| Input boundaries | Zod schemas before every write; profile row re-validated on read and rejected if its id is not the caller's | `profiles.test.ts`, `profile.test.ts` (mocked) |
| Error hygiene | Fixed user-facing copy; raw provider/PostgREST messages never rendered | `authErrorMessage.ts`, `SignInForm.test.tsx`, `AuthProvider.test.tsx` |
| Key containment | Publishable key only; secret prefix rejected at construction; build output scanned | `supabase-client.test.mjs`, `verify-build-secrets.mjs` (T7) |
| No elevated SQL | No trigger, no `SECURITY DEFINER`, no service role in the request path | Migration inspection; T8/T9 evidence |

Mocked tests (session provider, queries, guards) are kept separate from live tests (pgTAP in Postgres, T9 over HTTP). No live test creates a user account or changes database state.

## Consequences

- Phase 1 works with a single, boring authentication path and no external provider credentials.
- Profile creation depends on the application running, not on the database. A future requirement to provision profiles for users who never sign in would force a trigger or an admin path — and that would need a new ADR, not an amendment here.
- Self-only visibility is sufficient while no organisations exist. Phase 2's E2E ("signup → personal org → …") will make co-member reads necessary, so this ADR must be revisited then.
- Because `anon` holds no table privileges, the publishable key cannot read any profile even if a policy were misconfigured; privilege and policy are deliberately independent layers.
- Local email confirmation (`false`) and the client-only password rule are safe for development but are **not** a production decision; both are deferred below with explicit resolution points.

## Deferred decisions

These are deliberately **Deferred**, not Accepted. Nothing in this task changes them.

### Decision 4 — Hosted email confirmation

**Status:** **Deferred.** Local development and automated tests may retain their existing configuration (`enable_confirmations = false`, localhost redirect URLs), which keeps sign-up deterministic.

**Must be resolved before external users are onboarded to the hosted production environment.** At that point email confirmation must be enabled, and its email delivery and redirect configuration verified end to end — including that a confirmation link returns the user to the correct hosted origin and that the sign-up form's "check your inbox" state is exercised against the real mailer. The decision record should then state the hosted setting and where it is configured.

### Decision 5 — Server-side password policy

**Status:** **Deferred.** No `[auth.password]` block exists, so the application's 8–72 character rule lives only in the Zod client schema while the server applies Supabase's default.

**Must be resolved before production deployment.** Configure Supabase Auth's server-side password policy so it is consistent with the application's validation. This task does not alter the existing password rules or configuration; aligning the two is a separate, tested change, and the chosen minimum length must not exceed the application's stated rule without updating it.

## Alternatives considered

| Alternative | Why rejected |
|---|---|
| `auth.users` AFTER INSERT trigger for provisioning | Requires `SECURITY DEFINER`; a signup trigger has no tenant to verify, conflicting with AGENTS.md §4. Also fails invisibly to the user and is harder to exercise in integration tests |
| Client `insert` without conflict handling | A retry or concurrent load would raise a uniqueness error on a path that should be a no-op |
| Magic link or external OAuth in Phase 1 | Needs hosted provider credentials and a redirect/mailer flow; neither is approved or configured |
| Public or org-scoped profile reads in Phase 1 | There is no membership model yet, so any such policy would be `USING (true)` — banned by §7.7 |
| A `SECURITY DEFINER` RPC for profile writes | Unnecessary privilege elevation; RLS-governed table writes are the documented path |

## Decision status

| # | Item | Implemented | Status | Resolution point |
|---|---|---|---|---|
| 1 | Email + password as the only auth method (no OAuth) | Yes | **Accepted** | — (OAuth may be reconsidered later; that would need a new ADR) |
| 2 | Client-side idempotent provisioning, no trigger, no `SECURITY DEFINER` | Yes | **Accepted** | — |
| 3 | Self-only SELECT/INSERT/UPDATE; no DELETE; no `anon` privileges | Yes | **Accepted** | — |
| 3a | Widening profile reads to organisation co-members | No — Phase 2 | Not authorised here | Only with the approved membership model and tested RLS |
| 4 | Hosted email confirmation enabled and verified | Local: disabled by design | **Deferred** | Before external users are onboarded to hosted production |
| 5 | Server-side password policy consistent with app validation | No — absent | **Deferred** | Before production deployment |

Decisions 1–3 are accepted as implemented on 2026-12-10. Decisions 4–5 remain deferred and must be resolved at the points above before production use. Any change to an accepted decision requires a new ADR, not an edit to this one.
