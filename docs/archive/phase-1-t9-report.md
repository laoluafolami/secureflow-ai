# Phase 1 — T9 report (authentication negative integration tests)

- **Date:** 2026-12-10
- **Task:** T9 of `docs/archive/phase-1-plan.md`, implemented against the running local Supabase stack
- **Result:** T9 was **not** previously implemented. It is now implemented as a live integration test; 4/4 assertions pass against the real stack, `npm run check` still passes (158 frontend tests + all static gates), and no prohibited file was modified.
- **Not done (out of scope):** T10's CI wiring. `.github/workflows/ci.yml` was not touched.

## 1. Exact T9 requirements (quoted)

From `docs/archive/phase-1-plan.md` §4:

> **T9 — AuthN negative integration tests.**
> Script/Deno test against the local stack: no token → 401; forged signature → 401; expired token → 401; valid publishable key + no user → `profiles` returns zero rows (not 200 with data). Requires Docker.
> *Test:* the four assertions above.

Supporting obligations from the same plan: §1.5 (publishable key maps to `anon`; the secret key is never in the browser), §1.7 (RLS pgTAP and AuthN negative tests are testing obligations), and §6 ("Expired token rejected — T9: expired HS256 JWT against PostgREST → 401"; "Forged token rejected — T9: wrong-signature JWT and no-token request → 401").

Dependency position: T9 comes after T2 (profiles/RLS) and T4 (session lifecycle), both complete.

## 2. Existing coverage versus missing coverage

| T9 element | Before this task | Action |
|---|---|---|
| Live test against the local stack (no mocks) | **Absent.** `tests/` held only unit tests of config validators and secret guards; `supabase/tests/rls/` held pgTAP (T2/T8), which runs inside Postgres and never exercises PostgREST/HTTP. | Added |
| No token → 401 | Absent | Added |
| Forged signature → 401 | Absent | Added |
| Expired token → 401 | Absent | Added |
| Publishable key, no user → no profile rows | Absent as an HTTP assertion; T8 proves the privilege fact in SQL, not over the API | Added |
| Wired into the database CI job | Not present; the `database` CI job runs `supabase test db` only (pgTAP). This is T10's task. | Deliberately left for T10 |

Already covered elsewhere and therefore not duplicated:

- Session/provider behaviour (sign-in error leaves state unchanged, sign-out clears cache, stale results dropped): `frontend/src/features/auth/AuthProvider.test.tsx` — **mocked**, correctly kept separate.
- Route guards (unauthenticated redirect, guest-only redirect, open-redirect rejection): `frontend/src/app/router.test.tsx` — **mocked**.
- Error hygiene: raw provider text is never rendered. Evidence: `SignInForm.test.tsx` asserts `screen.queryByText("Invalid login credentials")` is `null` and maps an unknown `"internal detail"` error to neutral copy; `AuthProvider.test.tsx` asserts `"Failed to fetch"` never reaches `error`; `frontend/src/features/auth/authErrorMessage.ts` contains the allowlisted copy; `ProfileQueryError` messages never include the raw PostgREST message.
- Profile provisioning/query logic: `frontend/src/lib/queries/profiles.test.ts` — **mocked**.

So the genuine gap was exactly the four live HTTP assertions.

## 3. Environment check (before writing anything)

| Requirement | Status |
|---|---|
| Local Supabase stack running | Yes — API `http://127.0.0.1:54321`, DB `127.0.0.1:54322` |
| PostgREST reachable with `public.profiles` migrated | Yes (T2 migration applied) |
| Signing material for forged/expired tokens | `supabase status -o env` exposes `JWT_SECRET` and `ANON_KEY`; used at runtime, never printed or committed |
| Node supports the needed APIs | Node v24.15.0 locally (`fetch`, `node:test`); CI targets Node 22, which has both |
| Docker | Not needed beyond the already-running stack; no reset/stop performed |

Empirical probe before implementation (read-only `GET /rest/v1/profiles`): no headers → `401`; `apikey` only → `401`; valid `anon` JWT → `401` with `42501 permission denied`; garbage token → `401` `PGRST301`. This confirmed the four cases are distinguishable and safe to assert separately.

## 4. Implementation summary

**One new file:** `tests/auth-negative.integration.test.mjs` (Node's built-in test runner; no new dependency).

How it works:

1. **Configuration.** Reads `SUPABASE_URL` / `SUPABASE_PUBLISHABLE_KEY` / `SUPABASE_JWT_SECRET` when set, otherwise parses `supabase status -o env`. If anything is missing it fails with a message naming the variable and the `supabase start` remedy — it never skips silently, so it cannot pass vacuously.
2. **Readiness.** A `before` hook probes `${API_URL}/rest/v1/` and fails with a clear message when the stack is down.
3. **Token construction.** A minimal HS256 signer (`node:crypto`) builds a well-formed `authenticated` payload — same `iss`/`role`/`sub`/`iat`/`exp`/`aud` claims Supabase issues — signed either with the stack's real secret (expired case) or with a deliberately wrong secret (forged case). No user is created and no database row is written.
4. **The four assertions:**
   - **No token** → request with no headers at all; asserts `401`, a PostgREST error body, and no profile row.
   - **Forged signature** → valid `apikey` + HS256 token signed with the wrong secret; asserts `401`, a token/signature failure (`PGRST301`, e.g. "None of the keys was able to decode the JWT"), **and** that the body does not contain `42501`/`permission denied` — proving the token is rejected before any privilege check.
   - **Expired token** → HS256 token signed with the **real** secret, `exp` 60 s in the past; asserts `401` and that the rejection names expiry (`/expired/i`, observed as `PGRST303 "JWT expired"`), which proves the signature was accepted and expiry alone caused the rejection.
   - **Publishable key, no user** → `apikey` header only; asserts the response contains **no profile rows**, and is either a rejection (`401`/`403`) or `200` with an empty array. Today the stack answers `401` with `42501 permission denied`, which is stricter than "zero rows" and is a direct consequence of T8 (no `anon` table privileges). Rows would fail the test.
5. **No data leakage.** `assertNoProfileRows` rejects any response containing a row object or a non-empty array; the tests never send a credential that could succeed, and no secret is printed.

Mocks versus live: this file uses **no mocks**. It is the only test in the repository that exercises PostgREST and JWT verification over HTTP; all other auth tests remain mocked and unchanged.

## 5. Files created or modified

| File | Change |
|---|---|
| `tests/auth-negative.integration.test.mjs` | **Created** — the four T9 live assertions |
| `package.json` | **Modified** — added `"test:auth": "node --test tests/auth-negative.integration.test.mjs"`. Deliberately **not** added to `check`, because `npm run check` must pass without Docker; T10 adds the CI database step that runs it after `supabase start` |
| `docs/reports/phase-1-t9-report.md` | **Created** — this report |

Nothing else was created, modified or deleted.

## 6. Commands executed and results

| Command | Result |
|---|---|
| `npx eslint tests/auth-negative.integration.test.mjs` | exit 0 (one `no-useless-assignment` finding was fixed in the file, not suppressed) |
| `npm run test:auth` | **4 tests, 4 pass, 0 fail, exit 0** |
| `SUPABASE_JWT_SECRET=deliberately-wrong-secret node --test tests/auth-negative.integration.test.mjs` | **3 pass, 1 fail, exit 1** — the expired test fails because the token can no longer be verified. This mutation run proves the suite is not vacuous: correct-secret verification really is exercised |
| `npm run check` | exit 0 — ESLint, shared + frontend typechecks, Supabase config validator, all root unit tests, **158 frontend tests / 15 files**, `deno check/lint/fmt` |

Live output of `npm run test:auth`:

```
✔ requests without a token are rejected with 401
✔ a forged signature is rejected with 401 and no data
✔ an expired token is rejected with 401 and no data
✔ the publishable key alone (no user) returns no profile rows
ℹ tests 4  ℹ pass 4  ℹ fail 0
```

Observed responses (status and PostgREST code only; no payload data was returned in any case):

| Case | Status | Body |
|---|---|---|
| No token | 401 | `42501 permission denied for table profiles` |
| Forged signature | 401 | `PGRST301` "None of the keys was able to decode the JWT" |
| Expired token (valid signature) | 401 | `PGRST303` "JWT expired" |
| Publishable key, no user | 401 | `42501 permission denied for table profiles` |

Both 401 shapes are asserted, and the forged case additionally asserts the absence of `42501`, so "wrong signature" and "no privilege" cannot be confused with each other.

## 7. Limitations

1. **CI wiring is absent by design.** `.github/workflows/ci.yml` was not modified (T10 owns the database job). Until T10 adds `npm run test:auth` after `supabase start`, T9 runs locally only; the existing `database` job still runs pgTAP alone. GitHub Actions has never executed for this repository (no remote/commit), so this remains unproven in CI.
2. **T9 case 4 is satisfied in its stronger form.** The plan's wording "returns zero rows (not 200 with data)" describes an `anon` role that could query the table. Because `public.profiles` grants nothing to `anon` (T8), the API answers `401/42501` rather than `200 []`. The assertion accepts either outcome and rejects rows, but the literal "200 with zero rows" path is unreachable while T8 holds — that is the intended security posture, not a gap.
3. **Dependencies on the local stack's internals.** The harness reads `JWT_SECRET` via `supabase status -o env`, a local-only affordance. It never runs against a hosted project; the environment-variable overrides exist for CI, where the stack is local (`supabase start`).
4. **Scope of the negatives.** T9 asks only for the four cases, so there is no positive control (a real signed-in user reading their own profile) in this file; that behaviour is covered by pgTAP `profiles_test.sql` (T2) and the mocked query tests. No user accounts were created by these tests, and no database state changed.
5. **Path traversal/existence of the endpoint** is evidenced by PostgREST-shaped error bodies (a 404 would fail `assertPostgrestRejection`), not by a separate smoke test.

## 8. Prohibited actions — confirmation

| Restriction | Status |
|---|---|
| Modify approved architecture documents | Not done |
| Weaken RLS, grants, auth checks or route protections | Not done — no migration, policy or grant touched |
| Service-role credentials in frontend code | Not done — no key was added anywhere; no secret value appears in any file or test output |
| Add OAuth / another auth provider | Not done |
| Add password reset / email change | Not done |
| Add migrations, RPCs, triggers or Edge Functions | Not done |
| Modify T7 or T8 | Not done — `scripts/lib/build-secret-checks.mjs`, `scripts/verify-build-secrets.mjs`, `tests/build-secrets.test.mjs`, `supabase/tests/rls/*` untouched |
| `supabase db reset` / `supabase stop` / Docker cleanup | Not run — the stack was used as-is |
| Expose or commit `.env.local` values | Not done — `.env.local` was never read or printed; status values were consumed in memory only |
| Start T10 | Not started — CI was not modified |

T9 is complete. Work stops here.
