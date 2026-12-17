# Phase 1 — T4: Session lifecycle provider

- **Date:** 2026-12-10
- **Scope:** T4 only (`docs/reports/phase-1-plan.md` §4 as relocated to `docs/archive/phase-1-plan.md`)
- **Status:** Complete. 54 frontend unit tests pass (15 new for the provider); `npm run check` and `npm run build:frontend` pass.

## 1. Implementation summary

T4 adds `features/auth/AuthProvider.tsx` and `useAuth()`, owning the Supabase session for the app:

- resolves the initial session with `getSession()` and keeps it current through `onAuthStateChange`;
- provisions the signed-in user's profile through the existing T3 `ensureProfile()` (never a duplicate query path);
- exposes `loading | authenticated | unauthenticated | error` so a router can avoid a redirect flash (T5);
- clears the TanStack Query cache on sign-out and on any user change;
- discards stale asynchronous results, including a slow initial `getSession()` that resolves after a newer auth event;
- unsubscribes on unmount and guards all late callbacks.

No database, migration, RLS policy, Edge Function or client-construction change was made.

## 2. Files created or modified

| File | Change |
|---|---|
| `frontend/src/features/auth/AuthProvider.tsx` | New: provider, `useAuth`, session/profile state machine. |
| `frontend/src/app/queryClient.ts` | New: the single TanStack Query client the provider clears. |
| `frontend/src/features/auth/AuthProvider.test.tsx` | New: 15 provider tests (jsdom + Testing Library). |
| `frontend/package.json` / `frontend/package-lock.json` | Added `@tanstack/react-query@^5.108.7` (runtime) and `jsdom@^31.0.1`, `@testing-library/react@^16.3.3` (dev). |
| `docs/reports/phase-1-t4-report.md` | This report. |

`vite.config.ts` already included `src/**/*.test.tsx`, so no test-config change was needed. `main.tsx`, `App.tsx`, the Supabase client, profile schemas/queries and all T2 files are untouched.

## 3. Session lifecycle behaviour

State shape: `{ status, session, user, profile, error }` plus `signIn(email, password)` and `signOut()` methods.

**Initial resolution.** On mount the provider subscribes with `onAuthStateChange`, then awaits `getSession()`:

- session present → `loading`, then profile provisioning, then `authenticated`;
- session absent → `unauthenticated`;
- `getSession()` error → `error` with "Your session could not be loaded. Sign in again.", never the raw message.

**Auth events.** `SIGNED_IN`, `SIGNED_OUT`, `TOKEN_REFRESHED`, `USER_UPDATED` and `INITIAL_SESSION` all flow through one `applySession()`:

- a **different user id** (including `null`) starts a new generation, clears the query cache, drops the previous profile immediately, and loads the new profile;
- the **same user** while loading/authenticated only refreshes `session`/`user`, so token refreshes do not refetch the profile;
- repeated `null` sessions are idempotent — the first one commits `unauthenticated`, later ones do not churn state or clear caches;
- the same user after an `error` state retries provisioning.

**Stale-operations protection.** Two independent guards:

1. `generationRef` increments on every user change, sign-out, unsubscribe and remount. `loadProfile()` captures its generation and refuses to commit if it no longer matches, so user A's slow result can never land in user B's session.
2. `eventAppliedRef` is set by the first auth event; a slower `getSession()` result is then ignored, so an out-of-date initial lookup cannot overwrite a newer sign-in/sign-out.

**Cleanup.** The effect returns a cleanup that deactivates the listener, invalidates the generation, and calls `subscription.unsubscribe()`. A trailing event after unmount cannot update state.

**Sign-out.** `signOut()` calls `supabase.auth.signOut()`; on success it immediately invalidates the generation, clears the query cache and commits `unauthenticated` rather than waiting for `SIGNED_OUT`. On failure it returns the Supabase error and leaves the session intact. `signIn()` likewise returns the `AuthError` instead of throwing, and session state is driven only by auth events so a failed sign-in cannot appear successful.

## 4. Profile integration

- Calls the existing `ensureProfile()` from `lib/queries/profiles.ts` once an authenticated session exists; that function is already idempotent (`ON CONFLICT (id) DO NOTHING`) and RLS-bound.
- Reuses the shared `lib/supabaseClient.ts` browser client; no second client, no service-role path, no new query logic.
- The returned row is stored as `profile`; `ProfileQueryError` messages are already safe for display, so they are surfaced as `error` while unknown errors map to "Your profile could not be loaded. Try again."
- A failed provisioning moves the provider to `error`, not a half-authenticated state with another user's data.

## 5. Cache management

`frontend/src/app/queryClient.ts` exports one `QueryClient`, placed at the `app/queryClient.ts` location specified by architecture §6. The provider calls `queryClient.clear()` whenever the user id changes and on a successful sign-out (both before and independently of the `SIGNED_OUT` event). T4 adds no queries and no polling; later query modules inherit the cleared-on-identity-change cache.

## 6. Tests and exact results

`frontend/src/features/auth/AuthProvider.test.tsx` — jsdom, Testing Library `renderHook`, mocked `lib/supabaseClient` and `lib/queries/profiles`:

| Scenario | Tests |
|---|---|
| Initial authenticated session | restores session, provisions profile (`ensureProfile` called once), ends `authenticated` |
| No session | settles `unauthenticated`, no profile call |
| Initial resolution error | `error` state with a safe message (raw "Failed to fetch" not surfaced) |
| Auth state changes | sign-in event loads profile; same-user token refresh does not refetch; `SIGNED_OUT` clears session/profile/cache; user switch drops old profile and cache immediately |
| Profile loading/creation | provisioning failure → `error`; late result from previous user ignored |
| Stale initial resolution | slow `getSession()` for user A after sign-in as user B is ignored |
| Sign-in / sign-out | failed sign-in returns the error and keeps `unauthenticated`; successful sign-out clears everything; failed sign-out keeps the session |
| Subscription cleanup | one subscription, `unsubscribe` called on unmount, post-unmount event ignored |
| Hook contract | `useAuth` outside the provider throws |

Executed results:

| Check | Result |
|---|---|
| `npx vitest run` (in `frontend/`) | **PASS** — 3 files, **54/54 tests**; provider 15/15, schemas 17/17, queries 22/22 |
| `npm run check` | **PASS** — exit 0: lint, shared + frontend typechecks, Supabase config verification, 8 + 14 + 9 + 5 Node tests, 54 frontend tests, Deno check/lint/fmt |
| `npm run build:frontend` | **PASS** — exit 0, `tsc --noEmit` + Vite build, 16 modules, `dist/` produced |

During implementation the first test run (6 failures) exposed a genuine bug: an initial `null` session left the provider stuck in `loading` because the "no session" branch returned before committing `unauthenticated` (the previous user id was also `null`, so no "new user" transition ran). It was fixed in `applySession` (now commits `unauthenticated` once when the session is absent) and re-tested; all 54 tests then passed. No test was weakened to obtain that result.

## 7. Outstanding issues and limitations

1. **No live-stack execution.** All provider tests use a mocked Supabase client; no real `getSession()`/`onAuthStateChange`/GoTrue request was exercised. The profile layer's DB behaviour is covered by T2 pgTAP, but the provider has not been run against the local stack.
2. **Provider not mounted in the app yet.** `main.tsx` still renders the Phase 0 placeholder; wiring `AuthProvider` and `QueryClientProvider` into `app/providers.tsx` is T5. The build therefore still contains 16 modules and neither TanStack Query nor the provider is in the bundle.
3. **Redirect-flash prevention is only enabled, not proven.** The `loading` state exists for T5's guard; whether a flash occurs depends on the router built there.
4. **`StrictMode` double-mount** is handled by per-mount generation resets and cleanup, but the test suite renders without `StrictMode`, so double-invocation behaviour is reasoned, not directly asserted.
5. **jsdom + Testing Library added** (plan §3 proposal) because T4 tests a React provider; these are dev-only. RTL auto-cleanup is invoked explicitly.
6. **No profile update flow here.** `updateProfile()` remains unused until T6's UI; T4 only provisions/reads the profile.
7. **Profile creation uses a default (null) display name.** T6 may prompt for a real name; no new provisioning rule was invented.

## 8. Security restrictions respected

- Publishable key only; no service-role key referenced, imported or required.
- No RLS bypass; all data access uses the shared user-JWT client and existing policies. No T2 migration or policy was modified.
- No database trigger, `SECURITY DEFINER` function, RPC, new Edge Function or OAuth provider; email/password stays the only method.
- No new DELETE path and no weakening of profile access rules.
- Cache and profile state are cleared on sign-out and every user change, so one account's data cannot leak into another's session.
- Only safe error messages are stored; raw Supabase errors stay out of state.
- React remains 19; dependencies added are the plan-specified TanStack Query plus dev-only test tooling.

## 9. Scope confirmation

T5 and all later tasks were not started: no router, protected routes, `app/providers.tsx`, auth UI, build-secret guard, auth-negative tests, organisations, repositories, migrations or Edge Functions were created. Documentation relocation was **not** reversed.

## 10. Documentation relocation note

The authoritative plan was found at `docs/archive/phase-1-plan.md`; its T4 section is intact and was followed exactly (`features/auth/AuthProvider.tsx` + `useAuth()`, `getSession()` on mount, `onAuthStateChange`, `signIn`, `signOut`, TanStack Query cache clearing on `SIGNED_OUT` and user change, initial loading state). The relocation did not prevent locating the plan or change the task. `docs/reports/` contained only the T3 report before this task; no documentation file was moved, renamed or restored, and `docs/archive/phase-1-t3-report.md` was left as found.
