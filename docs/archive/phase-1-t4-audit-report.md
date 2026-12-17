# Phase 1 — T4: Session lifecycle audit (read-only)

- **Date:** 2026-12-10
- **Scope:** T4 security and correctness audit. Read-only: no source, test, dependency, database, policy or documentation file was modified.
- **Verdict:** **Approve.** No confirmed defect. Two low-risk hardening recommendations and several test-coverage gaps are recorded below.

## 1. Files inspected

| Path | Purpose |
|---|---|
| `frontend/src/features/auth/AuthProvider.tsx` | Provider, session state machine, stale-result guards, sign-in/out. |
| `frontend/src/features/auth/AuthProvider.test.tsx` | 15 provider tests. |
| `frontend/src/app/queryClient.ts` | TanStack Query singleton the provider clears. |
| `frontend/src/lib/queries/profiles.ts` | `ensureProfile()` used by the provider. |
| `frontend/node_modules/@supabase/auth-js/dist/module/GoTrueClient.js` and `.d.ts` | Installed Auth implementation and its documented callback contract. |
| `frontend/node_modules/@supabase/auth-js/package.json`, `@supabase/supabase-js/package.json` | Installed versions: both **2.120.0**. |

Also reviewed for context: `frontend/src/lib/supabaseClient.ts`, `frontend/src/lib/schemas/profile.ts`, `frontend/src/main.tsx` (not mounted yet), and `frontend/package.json` (`@supabase/supabase-js@^2.120.0`, `@tanstack/react-query@^5.108.7`).

## 2. Findings

### F1. `onAuthStateChange` callback and profile work — safe, with a caveat

The callback (`AuthProvider.tsx:217-223`) is **synchronous and returns `void`**. It calls `applySession(session)` (`:138-200`), which may call `void loadProfile(session, generation)` (`:198`). `loadProfile` (`:100-128`) calls `ensureProfile()` at `:103`; `ensureProfile` then calls `client.auth.getUser()` at `profiles.ts:70`. So a Supabase operation **is initiated synchronously inside the auth callback**, although its promise is detached with `void` and the callback itself never awaits it.

In the installed auth-js 2.120.0:

- The sync overload is explicitly documented as safe: `GoTrueClient.d.ts:2071` — “Safe to use without an async function as callback”, and `:2073-2077` states that common reentry patterns including `getUser` from inside a handler “complete normally”. Only `refreshSession`/refresh-routing calls from a `TOKEN_REFRESHED` handler are called out as a hazard, and that warning applies to the deprecated **async** overload (`:2091-2094`).
- `_notifyAllSubscribers` awaits each callback's return value (`GoTrueClient.js:4400-4426`). Because this callback returns immediately, the profile chain cannot hold the notification open.
- Init-chain notifications are queued and flushed only after `initializePromise` settles (`GoTrueClient.js:347-374`), so `getSession`/`getUser` from the callback cannot deadlock on initialization.
- The client is lockless by default (`GoTrueClient.js:140-151`, `:200`; no custom `lock` is passed by `supabaseClient.ts`), so the legacy `navigator.locks` deadlock path does not apply.
- `TOKEN_REFRESHED` is emitted before `refreshingDeferred` resolves (`GoTrueClient.js:4347` then `:4352`). Since the callback returns `void`, the notification still completes and the deferred resolves; only an awaited (async) callback could deadlock here.

**Caveat (low risk, not a defect):** the safety argument depends on `ensureProfile()`'s internal `getUser()` never being awaited by the callback and on auth-js behavior. If the callback were ever made `async`, or profile provisioning were awaited, this becomes the documented deadlock pattern. Hardening recommendation R1 below.

### F2. `getSession()` vs auth-event race — correctly handled

- `eventAppliedRef` (`:90`, set at `:221`) makes the initial `getSession()` result a no-op once any auth event has been applied (`:228`). A stale initial lookup therefore cannot overwrite a newer sign-in/sign-out.
- The reverse order is also safe: if `getSession()` wins, a later event with the same user only refreshes `session`/`user` (`:175-185`), and a later event with a different user starts a new generation (`:143-157`).
- Covered by the test “ignores a slow getSession result that arrives after a newer auth event” (`AuthProvider.test.tsx:230-252`).

### F3. Generation guard — correct and comprehensive

`generationRef` (`:83`) is incremented on: new user (`:144`), initial signed-out resolution (`:164`), sign-out (`:277`), and effect cleanup (`:259`). `loadProfile` checks both `mountedRef` and the captured generation before committing success (`:104`) or error (`:115`). Consequences:

- user A's late profile result cannot commit after user B signs in;
- a result cannot commit after sign-out or unmount;
- remounts (including StrictMode) invalidate any in-flight work from the previous effect instance.

Covered by “ignores a late profile result from a previous user” (`test:272-303`).

### F4. Sign-out and account switching — cache and profile reliably cleared

- A successful `signOut()` immediately increments the generation, resets `userIdRef`, calls `queryClient.clear()` and commits `unauthenticated` (`:277-285`), not waiting for `SIGNED_OUT`.
- `applySession` clears `queryClient` and drops `profile` on **any** user-id change (`:143-153`), which covers `SIGNED_IN` for a different user and `SIGNED_OUT`.
- The `SIGNED_OUT` event after a successful `signOut()` is idempotent (`:158-174`): the reference id is already `null` and status is already `unauthenticated`.
- Failed sign-out keeps the session and cache intact (`:288-291`), which is correct.

Covered by `test:179-196`, `test:198-227`, `test:332-353`, `test:355-375`.

### F5. StrictMode double mount — safe by construction, untested directly

On each effect mount the provider resets `mountedRef`, `userIdRef`, `statusRef`, `profileRef` and `eventAppliedRef` and bumps the generation (`AuthProvider.tsx:203-212`). Cleanup deactivates the per-effect `active` flag, marks unmounted, bumps the generation and unsubscribes (`:255-261`).

- The first effect's `getSession()` and event callbacks are ignored via the per-effect `active` closure, so they cannot commit.
- Any first-effect `loadProfile` is invalidated by the cleanup generation bump, even though `mountedRef` becomes `true` again on remount.
- The second effect subscribes once more (the first is unsubscribed), so there is no duplicate active listener.

No defect found. No test renders under `StrictMode`; this is a coverage gap (G2).

### F6. Documented initial-state bug is genuinely fixed

The earlier “stuck in `loading` on a null initial session” regression is addressed at `:158-174`, which commits `unauthenticated` when the status is still `loading` even though no user-id transition occurs. The test at `test:130-137` exercises exactly this path.

### F7. Error handling — safe

Auth and query failures are reduced to safe text (`:55-62`, `:230-249`); raw Supabase messages are not placed in state. A `ProfileQueryError`'s message is reused because that class is already designed as display-safe (`profiles.ts:34-45`). A failed sign-in returns the `AuthError` without altering the reported session (`:264-270`, tested at `test:308-330`).

### F8. Tests: strong on state machine, silent on callback and StrictMode

The 15 tests cover initial resolution (authenticated/null/error), sign-in event, token refresh, `SIGNED_OUT`, user switch, provisioning failure, stale profile, stale initial `getSession`, sign-in error, sign-out success/failure, unsubscribe, and hook misuse. They do **not** cover:

- whether auth callbacks remain synchronous (deadlock contract);
- `StrictMode` double mount;
- an in-flight profile load finishing after `SIGNED_OUT` (only user-switch is covered);
- a non-`ProfileQueryError` failure mapping to the generic message;
- recovery from an initial `getSession()` error via a later event.

The mock replaces `lib/queries/profiles` and `lib/supabaseClient`, so no real auth/profile interaction is exercised. This matches T4's unit-test scope and the DB layer is covered by T2 pgTAP.

## 3. Confirmed defects and risks

| ID | Severity | Item |
|---|---|---|
| — | None | No confirmed security or correctness defect. |
| R1 | Low (hardening) | Profile provisioning is initiated synchronously from the auth callback (`AuthProvider.tsx:198` → `profiles.ts:103,70`). Safe on auth-js 2.120.0 per F1, but deferring the call (e.g. `queueMicrotask`/`setTimeout(0)`) would remove reliance on callback reentrancy and keep the code safe if the callback ever becomes `async`. Optional. |
| R2 | Low (test gap) | No `StrictMode` test and no in-flight-load-after-`SIGNED_OUT` test; both behaviours are correct by inspection but unproven at runtime. Optional additions. |
| R3 | Informational | While `signOut()` awaits the network, an in-flight provisioning can still commit `authenticated` briefly before `signOut()` clears state/cache. No data crosses accounts; state settles `unauthenticated`. |

No hard-coded credentials, service-role usage, RLS bypass, direct database access, new DELETE path, trigger, `SECURITY DEFINER` function, Edge Function or OAuth provider was found.

## 4. Is the Supabase Auth callback implementation safe?

**Yes, for the installed version.** The handler is a synchronous `void` callback; it performs no `await` and returns before provisioning starts (`AuthProvider.tsx:217-223`). Supabase auth-js 2.120.0 documents sync callbacks with `getUser` reentry as safe (`GoTrueClient.d.ts:2071-2077`), queues notifications produced during initialization until it completes (`GoTrueClient.js:347-374`), and runs lockless by default (`:140-151`). The only documented reentrancy hazard — refresh work triggered from a `TOKEN_REFRESHED` handler — cannot deadlock here because the callback does not return the profile promise and `refreshingDeferred` resolves right after notification (`:4347-4352`).

Residual risk is version/invariant-dependent: making the callback `async` or awaiting provisioning would reintroduce the documented deadlock pattern. That is recommendation R1, not a current defect.

## 5. Recommendation

**Approve T4.** Optionally, before or during T5:

1. Defer profile provisioning out of the auth callback (R1).
2. Add a `StrictMode` test and an in-flight-load-after-sign-out test (R2).

Neither is required for T4 acceptance, and neither was implemented in this read-only audit.

## 6. Confirmation

No file was modified during this audit except the creation of this report (`docs/reports/phase-1-t4-audit-report.md`). No code, test, dependency, lockfile, database object, policy, migration or other documentation file was changed. T5 was not started.
