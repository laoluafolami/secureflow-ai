# Phase 1 — T5: Router and protected routes

- **Date:** 2026-12-10
- **Scope:** T5 only (`docs/archive/phase-1-plan.md` §4, T5 entry)
- **Status:** Complete. 71 frontend unit tests pass (17 new); `npm run check` and `npm run build:frontend` pass (exit 0).

## 1. Implementation summary

T5 mounts the application: one provider composition root, one browser router, and two route guards built on the existing T4 `AuthProvider`. Nothing about authentication or profile loading was reimplemented.

- **Providers** (`app/providers.tsx`): `QueryClientProvider` (the existing shared `queryClient`) outside `AuthProvider`, which wraps the router. The query cache is outermost because the provider clears it on sign-out and on every user change; `AuthProvider` is above the router because the guards must read the same single session.
- **Routes** (`app/router.tsx`): exported as plain `RouteObject[]` data plus an `AppRouter` component. `/` redirects to the protected workspace (currently `/profile`), `/sign-in` is guest-only, `/profile` is protected, and `*` renders a not-found page. The browser router is created inside `AppRouter`, so importing the route table has no history side effects and tests can mount it with `createMemoryRouter`.
- **Guards** (`routes/guards.tsx`): `ProtectedRoute` and `GuestOnlyRoute` consume `useAuth()` and render `Outlet` when allowed.
- **Entries**: `main.tsx` renders `<StrictMode><AppProviders><App /></AppProviders></StrictMode>`; `App.tsx` renders `<AppRouter />`.
- **Dependency**: `react-router-dom@^7.18.7` (runtime), the router from the approved §6 stack; it was not present before. No other dependency changed. React remains 19.

Route elements are deliberately thin status pages, not layouts: T5 must not pre-empt the T6 design or the dashboard shell. No CSS, no navigation chrome, no card/grid scaffolding was introduced.

## 2. Files created or modified

| File | Change |
|---|---|
| `frontend/src/app/providers.tsx` | New: `QueryClientProvider` + `AuthProvider` composition root. |
| `frontend/src/app/router.tsx` | New: exported `routes` table and `AppRouter` (browser router). |
| `frontend/src/routes/guards.tsx` | New: `ProtectedRoute`, `GuestOnlyRoute`, path constants, `safeRedirectTarget`. |
| `frontend/src/routes/RouteStates.tsx` | New: `RouteLoading`, `RouteError`, `RouteNotFound`. |
| `frontend/src/routes/SignInPage.tsx` | New: minimal `/sign-in` route element (replaced by T6). |
| `frontend/src/routes/ProfilePage.tsx` | New: minimal `/profile` route element (replaced by T6/dashboard). |
| `frontend/src/app/providers.test.tsx` | New: 2 provider/mounting tests. |
| `frontend/src/app/router.test.tsx` | New: 15 routing and guard tests. |
| `frontend/src/App.tsx` | Modified: renders `AppRouter` instead of the Phase 0 placeholder. |
| `frontend/src/main.tsx` | Modified: wraps `App` in `AppProviders` inside `StrictMode`. |
| `frontend/package.json`, `frontend/package-lock.json` | Added `react-router-dom@^7.18.7`. |
| `docs/reports/phase-1-t5-report.md` | This report. |

No database, migration, RLS policy, Supabase client, profile query/schema or `AuthProvider` file was changed. `AuthProvider.tsx`, `queryClient.ts`, `lib/queries/`, `lib/schemas/` and all T2 SQL are byte-identical to T4.

## 3. Provider and router integration

```
StrictMode
└── AppProviders
    ├── QueryClientProvider  (shared queryClient)
    └── AuthProvider         (one session subscription, one profile load path)
        └── App → AppRouter → RouterProvider
            ├── /                → Navigate /profile
            ├── GuestOnlyRoute   → /sign-in
            ├── ProtectedRoute   → /profile
            └── *                → RouteNotFound
```

`AuthProvider` reads the session via `getSession()` and `onAuthStateChange` exactly as delivered in T4. The guards only read `status`, `error` and the current location; they never call Supabase, never call `ensureProfile()`, and never keep a second copy of session state. The single query cache is the same `frontend/src/app/queryClient.ts` instance, so the sign-out/user-change clearing already implemented still governs all future queries.

## 4. Route protection behaviour

**Status → rendering**

| `status` | `ProtectedRoute` | `GuestOnlyRoute` |
|---|---|---|
| `loading` | `RouteLoading` (`role="status"`), no redirect | `RouteLoading`, no redirect |
| `authenticated` | `<Outlet />` | `<Navigate>` to the requested target or `/profile` |
| `unauthenticated` | `<Navigate>` to `/sign-in?redirect=<encoded path+search+hash>` | `<Outlet />` |
| `error` | `RouteError` (`role="alert"`) with the provider's safe message | `RouteError` |

**Loading / redirect flash.** The initial session and profile provisioning both report `loading`, and both guards render status text instead of navigating. A returning signed-in user therefore never sees the sign-in route, and a signed-out user is not briefly shown a protected page. Covered by tests at `/profile` and `/sign-in`.

**Error is not "signed out".** An `error` status renders an alert with the provider's already-sanitised message and a "Try again" reload button. Redirecting instead would present a transient failure as an expired session and discard the attempted path.

**Preserved navigation.** An unauthenticated visit to `/profile` redirects to `/sign-in?redirect=%2Fprofile` (path, query and hash are preserved). Once authentication succeeds, the auth event moves the provider to `authenticated` and `GuestOnlyRoute` navigates to that target, replacing the history entry so Back does not bounce.

**Open-redirect defence.** `safeRedirectTarget()` accepts only a value that starts with `/`, is not protocol-relative (`//`), and contains no backslash; anything else falls back to `/profile`. Tested with `https://evil.example/steal`, `//evil.example` and `/\evil.example`.

**Authenticated users on auth routes.** `/sign-in` never shows the sign-in element to an authenticated user; they are redirected to their intended target or the workspace default.

**Unknown routes.** `*` renders `RouteNotFound` in place, for both authenticated and unauthenticated visitors, rather than redirecting — a typo cannot masquerade as a successful navigation, and an unknown path is not bounced into the auth flow.

**Maintainability.** `routes` is data; `WORKSPACE_PATH` / `SIGN_IN_PATH` are exported constants. Adding dashboard routes means adding a child of the `ProtectedRoute` route; adding a guest route means adding a child of `GuestOnlyRoute`. No guard logic has to change, and the not-found fallback stays last.

**Security note (also in `routes/guards.tsx`).** The guards are UX only. They decide what the browser renders; RLS in PostgreSQL is the access-control boundary, so a user who bypasses the router or edits the URL still receives no row they are not entitled to. No service-role credential, RLS change, policy, trigger or Edge Function was introduced, and the publishable-key-only client is unchanged.

## 5. Tests and exact results

### New tests

`frontend/src/app/providers.test.tsx` (jsdom, real `AppProviders`/`AuthProvider`, mocked `lib/supabaseClient` + `lib/queries/profiles`):

| # | Scenario |
|---|---|
| 1 | Children receive the auth context (`status`) and the exact shared `queryClient` instance. |
| 2 | Application mounting: an unauthenticated visitor sees `loading` first, then the `/sign-in` route with no premature sign-in heading. |

`frontend/src/app/router.test.tsx` (jsdom, `createMemoryRouter(routes)`, mocked `useAuth`):

| # | Scenario |
|---|---|
| 1 | Authenticated user renders the protected page at `/profile`, no redirect. |
| 2 | Unauthenticated user at `/profile` → `/sign-in?redirect=%2Fprofile`. |
| 3 | `loading` at `/profile`: status shown, no redirect after a tick. |
| 4 | `error` at `/profile`: alert with safe message, location unchanged. |
| 5 | Unknown path: not-found page rendered, no redirect. |
| 6 | Unauthenticated user at `/sign-in` renders sign-in. |
| 7 | `loading` at `/sign-in` renders status, no redirect. |
| 8 | Authenticated user at `/sign-in` → `/profile`. |
| 9 | Authenticated user at `/sign-in?redirect=%2Fprofile` returns to `/profile`. |
| 10–12 | Unsafe targets (`https://…`, `//…`, `/\…`) fall back to `/profile` with no query string. |
| 13 | `error` at `/sign-in` renders the alert. |
| 14 | Authenticated user at `/` → `/profile`. |
| 15 | Unauthenticated user at `/` → `/sign-in?redirect=%2Fprofile`. |

### Executed results

| Check | Result |
|---|---|
| `npx vitest run` (in `frontend/`) | **PASS** — 5 files, **71/71 tests** (providers 2, router 15, provider 15, queries 22, schemas 17) |
| `npm run check` | **PASS** — exit 0: ESLint, shared + frontend typechecks, Supabase config verification, 8 + 14 + 9 + 5 Node tests, 71 frontend tests, Deno check/lint/fmt |
| `npm run build:frontend` | **PASS** — exit 0, `tsc --noEmit` + Vite build, **218 modules**, `dist/assets/index-CPMjS4qz.js` 642.56 kB (gzip 186.56 kB) |

No test was weakened or skipped, and no failure was suppressed. The build was additionally inspected by hand (see §6).

## 6. Build-output inspection and findings for T7

Because the application is now actually mounted, the bundle changed from 16 to 218 modules and contains the whole auth stack. Two findings follow from that; **neither was acted on here**, because both belong to T7's build-secret guard and fixing them would change T1-owned files outside T5's scope.

1. **The `sb_secret_` prefix is present in `dist/`, twice, but no key material is.**
   - once from `@supabase/supabase-js`'s own API-key format check (`e.startsWith("sb_publishable_") || e.startsWith("sb_secret_")`);
   - once from T1's `lib/supabaseConfig.ts`, whose "assembled at runtime" `SECRET_KEY_PREFIX` (`["sb","secret"].join("_") + "_"`) was constant-folded to the literal by the minifier despite the comment claiming otherwise.

   `service_role` occurrences: **0**. The only `VITE_` names present are `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`, and they appear only inside error-message templates, not with values. So a naive `grep sb_secret_` in T7 would fail on vendored identifier strings rather than on a leak; T7 needs a rule that separates key *material* (e.g. `sb_secret_[A-Za-z0-9_-]{20,}`) from those literals, or a documented allowlist. This is a T7 decision and is flagged for review rather than decided here.
2. **No `.env.local` exists in this environment**, so the bundle contains no Supabase URL/key values and would throw "VITE_SUPABASE_URL is not set…" if opened. `npm run build:frontend` therefore proves compilation and bundling only; a runnable artifact requires the two `VITE_` values at build time, as intended for Netlify.

## 7. Outstanding issues and limitations

1. **No live-stack or browser verification.** Routing is proven by `createMemoryRouter` tests with a mocked `useAuth`; the provider is proven separately with a mocked Supabase client. No real GoTrue session was exercised, and the app was not opened in a browser (the build artifact cannot run without env values — see §6.2).
2. **Placeholder route elements.** `/sign-in` and `/profile` render a heading and one sentence. They are intentionally unstyled so T6 (auth/profile UI) and the dashboard phase can define the real design; they are not finished screens.
3. **No password-reset or sign-up route** exists yet — T6 owns those screens and their routes.
4. **No code splitting.** The single bundle is 642.56 kB and Vite warns about the 500 kB threshold. Route-level `lazy` should be considered with the dashboard, not in T5.
5. **`RouteError` recovery is a full page reload.** The provider exposes no retry API, so "Try again" reloads and re-runs session resolution. A retry hook can be added when the UI owns error presentation.
6. **`guest` redirect target is path-level only.** Preserving navigation works for the current route set; once nested protected routes exist, the same `redirect` mechanism carries the full path unchanged, but there is still no post-sign-in deep-link validation beyond `safeRedirectTarget`.
7. **Still uncommitted / CI never run.** The repository has no commits or remote; all checks above are local. The local Supabase CLI remains 3.5.0 while `ci.yml` pins 2.26.9 (pre-existing mismatch, untouched).

## 8. Security restrictions confirmed

- No RLS or authentication protection weakened; no policy, table, trigger, migration, RPC or Edge Function added or edited.
- No service-role credential in the frontend; the only client is the existing publishable-key `lib/supabaseClient.ts`.
- `AuthProvider` is the single session source; the guards neither bypass nor duplicate it, and neither calls Supabase directly.
- No OAuth introduced; email/password remains the only method.
- No fake authentication state or mock production data exists in application code (mocks are confined to test files).
- `?redirect=` is validated against open redirects (absolute path only, no `//`, no backslash).
- Error surfaces show only the provider's pre-sanitised messages, never raw Supabase/database text.
- React 19 and the approved §6 stack retained; the only dependency added is React Router.

## 9. Scope confirmation

T6 and all later tasks were **not** started: no sign-in or registration form, no password-reset UI, no profile edit UI, no dashboard screens, no repository management, no scan/findings functionality, no GitHub integration, no AI functionality, no build-secret guard (T7), no `anon`-privilege check (T8), no auth-negative tests (T9) and no CI database job (T10).

Documentation relocation was not reversed: the authoritative plan was read and followed at `docs/archive/phase-1-plan.md`, and no documentation file was moved, renamed or restored.
