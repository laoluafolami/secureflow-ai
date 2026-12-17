# SecureFlow AI — Post-login dashboard navigation report

- **Date:** 2026-12-10
- **Scope:** Frontend routing/authentication landing behaviour and profile-page navigation only
- **Status:** Complete. 150 frontend tests pass (15 files); `npm run check` and `npm run build:frontend` exit 0; the real application was driven in Chrome against the local Supabase stack through sign-up, refresh, profile, sign-out and sign-in.

## 1. Root cause

`WORKSPACE_PATH` in `frontend/src/routes/guards.tsx` was already `/dashboard`, and `GuestOnlyRoute` already falls back to it, so a *clean* sign-in was not rewriting the destination to `/profile` anywhere in the router. The profile page appeared after a successful sign-in through three real defects, all left over from the period when `/profile` **was** the authenticated landing page:

1. **The post-sign-in destination could be a guard artefact, not a user request.** `ProtectedRoute` builds `?redirect=<current path>` whenever `status` becomes `unauthenticated` while it is mounted. Signing out (account menu, Settings, or the profile page) flips exactly that state while the page is still mounted, so the guard manufactured `/sign-in?redirect=%2Fdashboard` or `…%2Fprofile`. `GuestOnlyRoute` then treats that value as "the path the user originally attempted" and honours it on the next sign-in. A user who signed out from `/profile` — or who reached `/sign-in?redirect=%2Fprofile` from the profile page at any earlier point — was therefore returned to `/profile` by a normal login.
2. **`/profile` was still the "workspace" destination in the not-found fallback.** `RouteNotFound`'s "Return to workspace" link pointed at `/profile`, so any mistyped path delivered the user to the standalone account page instead of the dashboard.
3. **The profile page had no way back.** `ProfileScreen` is a standalone T6 screen outside `DashboardShell`; it offered theme and sign-out only, so a user who arrived there was stranded.

Nothing in `AuthProvider` or the guards was weakened, and no session/redirect logic was duplicated.

## 2. Exact routing/authentication correction

| Requirement | Behaviour (and where it is enforced) |
|---|---|
| Successful sign-in → `/dashboard` | `GuestOnlyRoute` navigates to `safeRedirectTarget(requested) ?? WORKSPACE_PATH`; a normal sign-in carries no `redirect`, so it always lands on `/dashboard`. |
| Originally requested protected path is respected | An unauthenticated arrival at a protected route still becomes `/sign-in?redirect=<path>`, validated by `safeRedirectTarget` (absolute same-origin path only, no `//`, no backslash). |
| Sign-out does not manufacture a destination | `ProtectedRoute` now remembers whether a session was present (`hadSession` ref). When a session *ends* while the guard is mounted, it navigates to the bare `SIGN_IN_PATH` with no `redirect` hint; only a genuinely unauthenticated arrival gets one. |
| Authenticated `/sign-in` and `/` | Redirected to `/dashboard` (`GuestOnlyRoute`, and the `/` route's `<Navigate to={WORKSPACE_PATH}>`). |
| `/profile` stays protected and reachable | Unchanged: `/profile` is a child of `ProtectedRoute`, outside the shell. |
| Refresh on `/dashboard` | `loading` renders `RouteLoading`, never a redirect, so a restored session stays on `/dashboard` with no flash. |
| Sign-out still returns to sign-in | The bare `SIGN_IN_PATH` redirect above, `replace`, so Back cannot re-enter the signed-in page. |

The fix is one `useRef` and one branch in `ProtectedRoute`; no route, guard ordering or provider API changed.

## 3. Profile navigation correction

`ProfileScreen` now opens with a **Back to Dashboard** link above the page eyebrow, as the first item of `.workspace__intro`:

- real `<Link to="/dashboard">`, so it is deep-linkable and Back works;
- reuses the existing `.text-link` treatment (accent colour, hover underline, animated arrow) plus a two-rule `.text-link--back` refinement in `profile.css` that left-aligns it in the intro grid and slides the left arrow left instead of right;
- visible in both themes, keyboard focusable, no new dependency, no second dashboard navigation, no shell duplication.

`RouteNotFound`'s fallback button now reads **Return to dashboard** and targets `/dashboard`.

## 4. Files changed

Modified:

- `frontend/src/routes/guards.tsx` — `ProtectedRoute` distinguishes "signed out from this page" from "arrived without a session"; the former goes to bare `/sign-in`.
- `frontend/src/routes/RouteStates.tsx` — not-found fallback targets `/dashboard`.
- `frontend/src/features/profile/ProfileScreen.tsx` — Back to Dashboard link (`Link`, `IconArrowLeft`).
- `frontend/src/styles/profile.css` — `.workspace__intro .text-link--back` alignment and reverse arrow motion.
- `frontend/src/app/router.test.tsx` — reactive auth mock (`useSyncExternalStore`) so a session can end while a protected page is mounted; new tests for sign-out destination and unauthenticated `/dashboard`.
- `frontend/src/features/profile/ProfileScreen.test.tsx` — mounts inside a router; new test for the dashboard link.
- This report.

No other file was touched. No backend, migration, RLS policy, Edge Function, CI step or build-secret guard file was modified.

## 5. Tests and results

`npm run check` — exit 0 (lint, typecheck, frontend suite, Deno check/lint/fmt).

Frontend suite: **150 passed / 15 files**. Relevant cases:

| Test | File |
|---|---|
| lands an authenticated user on the dashboard | `app/router.test.tsx` |
| blocks an unauthenticated user from `/dashboard` (→ `?redirect=%2Fdashboard`) | `app/router.test.tsx` |
| sends a signing-out user to the bare sign-in route, not back to the page they left | `app/router.test.tsx` |
| sends an authenticated user away from sign-in / registration to the dashboard | `app/router.test.tsx` |
| sends an authenticated user from `/` to the dashboard | `app/router.test.tsx` |
| returns an authenticated user to the path they originally attempted | `app/router.test.tsx` |
| ignores unsafe redirect targets (`https://…`, `//…`, `/\…`) | `app/router.test.tsx` |
| keeps the standalone profile page protected | `app/router.test.tsx` |
| links back to the dashboard from the standalone profile page (href and click) | `features/profile/ProfileScreen.test.tsx` |
| signs out through the provider / reports a failed sign-out | `features/profile/ProfileScreen.test.tsx`, `pages/SettingsPage.test.tsx` |

`npm run build:frontend` — exit 0 (698.70 kB entry bundle; only the pre-existing chunk-size warning).

## 6. Actual browser verification

Real application, real session — not a harness:

- Vite dev server already serving the app at `http://localhost:5173`; local Supabase stack healthy at `http://127.0.0.1:54321` (no production project involved).
- Headless Chrome at 1440×900, driven over the DevTools protocol: real form input, real `supabase.auth` calls, no mocks.
- Fresh account created through the real `/sign-up` form (timestamped `@example.test` address; local development database only).

| # | Step | Result |
|---|---|---|
| 1 | Sign up via `/sign-up` | landed on `/dashboard`, "Security overview" visible — **PASS** |
| 2 | Reload `/dashboard` | stayed on `/dashboard` — **PASS** |
| 3 | Open `/profile`, find Back to Dashboard | link present, `href="/dashboard"` — **PASS** |
| 4 | Click Back to Dashboard | `/dashboard` — **PASS** |
| 5 | Sign out from the account menu on the dashboard | `/sign-in` with no `redirect` — **PASS** |
| 6 | Sign in with the same credentials | `/dashboard`, "Security overview" visible — **PASS** |
| 7 | Authenticated visit to `/sign-in` | redirected to `/dashboard` — **PASS** |
| 8 | Authenticated visit to `/` | redirected to `/dashboard` — **PASS** |
| 9 | Sign out from `/profile` itself | `/sign-in` with no `redirect` — **PASS** |
| 10 | Sign in again after the profile sign-out | `/dashboard` — **PASS** (this is the reported failure, now fixed) |
| 11 | Unauthenticated visit to `/dashboard` | `/sign-in?redirect=%2Fdashboard` — **PASS** |

Screenshots captured in a throwaway temp directory during the run and inspected: sign-up landing, profile page with the Back to Dashboard link, post-sign-out sign-in screen, post-sign-in dashboard, and the guarded dashboard. The stored files live outside the repository and are not committed.

**Limitations of this verification:** only the 1440×900 desktop viewport was exercised; the change adds one link and does not touch responsive layout, but mobile/tablet rendering of the profile page was not re-checked. Session *expiry* (as opposed to explicit sign-out) shares the same guard branch but was not driven separately. Hosted Supabase, production builds behind Netlify and cross-browser behaviour were not exercised.

## 7. Remaining issues

- None blocking. The profile page intentionally remains a standalone account screen (theme + sign-out + back link) rather than a second shell; it is reachable from the account menu and Settings.
- A user who bookmarks `/sign-in?redirect=%2Fprofile` from before this change will still be returned to `/profile` once, because that is a valid explicit request; the page now has a way out. No new such links can be generated.

## 8. Prohibited actions — confirmation

- The approved architecture baseline was not modified.
- No database schema, RLS policy, migration or Edge Function was changed.
- T7 build-secret guard files (`scripts/lib/build-secret-checks.mjs`, `scripts/verify-build-secrets.mjs`, `tests/build-secrets.test.mjs`) and CI steps were not touched.
- No password-reset functionality was added.
- No dependency was added; `package.json` files are unchanged.
- The dashboard and sidebar were not redesigned; both themes and existing authentication behaviour are preserved.
- No commit, deploy or production setting change was made.
