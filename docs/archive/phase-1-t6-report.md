# Phase 1 — T6: Sign-in, sign-up, sign-out and profile UI

- **Date:** 2026-12-10
- **Scope:** T6 only (`docs/archive/phase-1-plan.md` §4, T6 entry)
- **Status:** Complete. 107 frontend tests pass (36 new/updated); `npm run check` and `npm run build:frontend` pass (exit 0); the real application was exercised in Chrome against the local Supabase stack.

## 1. Screens and functionality implemented

| Screen | Route | Behaviour |
|---|---|---|
| Sign in | `/sign-in` | Email + password. Client validation, submit pending/disabled state, mapped auth errors, preserved `?redirect=` target after success. |
| Create account | `/sign-up` | Email + password + confirmation, password rules, duplicate-account and weak-password errors, real `auth.signUp`, explicit “check your inbox” state when Supabase returns no session. |
| Profile | `/profile` | Signed-in identity, monogram/avatar, email, account id, member-since date; display-name and avatar-URL display and editing; save/cancel; success feedback; sign-out. |
| Theme switch | persistent control | Light/dark, stored, applied before first paint. |

All authentication goes through the existing `AuthProvider`; no component calls Supabase directly. Profile reads/writes go through the existing `lib/queries/profiles.ts` (`updateProfile`, `ensureProfile` inside the provider); no query or validation logic was duplicated.

`AuthProvider` gained exactly three pieces of API, because the UI cannot legitimately do these itself:

- `signUp(email, password)` → `{ error, requiresEmailConfirmation }`, so registration is owned by the provider (state still follows the Supabase auth event, never the form).
- `applyProfile(profile)` → accepts the row returned by `updateProfile()` only when it belongs to the currently authenticated user, so the header/profile never shows a stale name.
- an internal `sessionRef`, so `applyProfile` can verify identity without re-fetching.

## 2. Design and animation details

**Composition.** An asymmetric two-column screen: a permanent deep-ink “signal” panel (brand, positioning statement, animated pipeline tracery) and a form column that follows the active theme. Not a centred card on a gradient. Below 1040 px the panel becomes a compact masthead so the form stays above the fold; below 560 px padding and type scale tighten further.

**Visual language.** Mint signal accent (`#46e0b8` dark / `#0a7d66` light), violet secondary used only as light, mono for eyebrows/labels/identifiers, a shield-and-signal-trace brand mark, clipped corner brackets, hairline gradient seam between columns, and a fine 68 px grid masked by a radial gradient. The workspace reuses the same tokens: sticky translucent header, identity card with status pulse, profile panel with divided rows, and a server-side-enforcement note.

**Motion (all deliberate, all disabled under `prefers-reduced-motion`):**

- aurora drift (22 s) and a slow signal scan-line across the panel;
- sequential node pulses on the three pipeline steps;
- card entry with a rise/fade, and a re-mount transition when switching sign-in ↔ registration;
- sliding segmented control with an animated thumb driven by the active route;
- input focus underline that scales from the left, focus ring growth;
- button hover lift, light sweep across the primary button, press scale, and a rotating spinner with a swapped label while submitting;
- validation messages that rise and nudge; form alerts that fade/slide in;
- success “pop” for the confirmation ring and the “Profile saved” toast;
- staggered card entry on the workspace, and the monogram status pulse.

No bouncing, no looping attention-seekers beyond the ambient scan and pulse.

**Accessibility.** Every field has a real `<label>`; errors are linked with `aria-describedby` and set `aria-invalid`; errors use `role="alert"`, loading uses `role="status"`, and the success/confirmation states use `role="status"`. The theme control is a `role="switch"` with `aria-checked`. Focus-visible rings are custom and consistent. All interactive elements are real buttons/links (mode switching is navigation, so Back works). Password reveal is a labelled toggle with `aria-pressed`.

## 3. Theme implementation

`app/ThemeProvider.tsx` owns `preference` (`light | dark | system`) and the resolved theme, writes `data-theme` plus `color-scheme` on `<html>`, persists to `secureflow-theme`, and listens to `prefers-color-scheme` while the preference is `system`. `index.html` contains a small bootstrap script that reads the same key and sets the attribute before first paint, so there is no wrong-theme flash. `tokens.css` defines the two complete palettes; both were designed separately (ink + mint glow for dark, warm paper + deepened teal for light) rather than inverted from one another. The brand panel intentionally stays ink in both themes.

## 4. Files created and modified

Created:

- `frontend/src/app/ThemeProvider.tsx`
- `frontend/src/components/Button.tsx`, `Field.tsx`, `Alert.tsx`, `ThemeToggle.tsx`, `icons.tsx`
- `frontend/src/features/auth/AuthShell.tsx`, `AuthPage.tsx`, `SignInForm.tsx`, `SignUpForm.tsx`, `authErrorMessage.ts`
- `frontend/src/features/profile/ProfileScreen.tsx`, `ProfileForm.tsx`
- `frontend/src/routes/SignUpPage.tsx`
- `frontend/src/lib/schemas/auth.ts`, `frontend/src/lib/zodFieldErrors.ts`
- `frontend/src/styles/tokens.css`, `base.css`, `auth.css`, `profile.css`
- tests: `app/theme.test.tsx`, `features/auth/AuthPage.test.tsx`, `SignInForm.test.tsx`, `SignUpForm.test.tsx`, `features/profile/ProfileScreen.test.tsx`
- `frontend/.env.local` (gitignored — local values only)
- this report

Modified:

- `frontend/src/features/auth/AuthProvider.tsx` — `signUp`, `applyProfile`, `sessionRef` (no change to the T4 state machine).
- `frontend/src/routes/SignInPage.tsx`, `frontend/src/routes/ProfilePage.tsx` — now render the real screens.
- `frontend/src/routes/RouteStates.tsx` — loading/error/not-found use the design tokens.
- `frontend/src/app/router.tsx` — `/sign-up` added to the guest-only group.
- `frontend/src/app/providers.tsx` — `ThemeProvider` added outermost.
- `frontend/src/index.css` — imports the four style layers (replaces the Phase 0 placeholder CSS).
- `frontend/index.html` — title, theme-color, pre-paint theme script.
- `frontend/src/features/auth/AuthProvider.test.tsx`, `frontend/src/app/router.test.tsx`, `frontend/src/app/providers.test.tsx` — extended for `signUp`/`applyProfile`, the `/sign-up` route and the real auth headings.

Not touched: `lib/supabaseClient.ts`, `lib/schemas/profile.ts`, `lib/queries/profiles.ts`, `app/queryClient.ts`, all SQL, migrations, policies and `supabase/config.toml`.

## 5. Dependencies added and reasons

**None.** React Router arrived in T5, TanStack Query in T4, Zod in T3. The plan allows the §6 stack but does not require every item now, so Tailwind, Radix and react-hook-form were deliberately not added: the forms are two to three fields and validate with the existing Zod schemas plus local state, which keeps the bundle and the test surface smaller. This is the one deviation from the plan’s parenthetical “react-hook-form + Zod”, and it removes rather than adds dependencies.

## 6. Tests and exact results

| File | Tests | Covers |
|---|---|---|
| `features/auth/SignInForm.test.tsx` | 7 | required fields, malformed email, trimmed submission, pending/disabled + spinner label, invalid-credential message, unmapped-code fallback, error cleared on edit, link to registration |
| `features/auth/SignUpForm.test.tsx` | 6 | weak password + mismatch, single submission, pending state, duplicate account, email-confirmation state, network failure |
| `features/profile/ProfileScreen.test.tsx` | 8 | identity details, sign-out pending, sign-out failure, save + toast + `applyProfile`, invalid avatar URL, blank name, query failure, cancel |
| `features/auth/AuthProvider.test.tsx` | 19 (+4) | existing lifecycle plus `signUp` success/confirmation/error and `applyProfile` ownership |
| `app/router.test.tsx` | 17 (+2) | existing guards plus `/sign-up` rendering and authenticated redirect away from it |
| `app/providers.test.tsx` | 2 | provider mount and real application mounting |
| `app/theme.test.tsx` | 5 | system default, system dark, toggle, persistence, second activation |
| `features/auth/AuthPage.test.tsx` | 4 | composition, sign-in ↔ registration navigation, active-mode semantics |
| `lib/queries/profiles.test.ts` | 22 | unchanged |
| `lib/schemas/profile.test.ts` | 17 | unchanged |

Executed:

| Check | Result |
|---|---|
| `npx vitest run` (in `frontend/`) | **PASS** — 10 files, **107/107 tests** |
| `npm run check` | **PASS** — exit 0: ESLint, shared + frontend typechecks, Supabase config verification, 8 + 14 + 9 + 5 Node tests, 107 frontend tests, Deno check/lint/fmt |
| `npm run build:frontend` | **PASS** — exit 0, `dist/index.html` 1.48 kB, CSS 26.07 kB (gzip 6.27 kB), JS 666.31 kB (gzip 193.31 kB); Vite warns that the single chunk exceeds 500 kB |
| Secret scan of `dist/` | `service_role`: **0**; no `sb_secret_` value material; only `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` appear |

The first test runs exposed test-only problems — a class referenced from a hoisted `vi.mock` factory, a provider test still asserting the old placeholder heading, and stale navigation-element references after a route remount. All were corrected in the tests, not by loosening the app.

## 7. Browser verification results

The application was driven in headless Chrome 158 via the DevTools protocol against the **real local Supabase stack** (GoTrue + PostgREST + Postgres on `127.0.0.1:54321`), not a mock. A local account was created through the UI (`t6.audit@secureflow.test`); its password exists only in the throwaway verification profile and is not committed anywhere.

| Step | Observed |
|---|---|
| Open `/` with no session | redirected to `/sign-in?redirect=%2Fprofile`, heading “Welcome back.” (the loading-before-redirect rule is asserted by unit tests, not visually observable in a final screenshot) |
| Theme toggle | `data-theme` light → dark, `localStorage` `secureflow-theme = dark` |
| Registration | `/sign-up` active mode, form submitted, landed on `/profile` (local confirmations disabled) |
| Profile provisioning | profile row created automatically, “Unnamed profile”, no errors |
| Edit profile | “Ada Lovelace” saved; toast “Profile saved”; identity card updated |
| Reload `/profile` | persisted name “Ada Lovelace” in both the identity card and details — proves the database write and RLS read |
| Light theme workspace | `data-theme` switched, all text readable |
| Authenticated visit to `/sign-in` | redirected to `/profile` |
| Sign out | redirected to `/sign-in?redirect=%2Fprofile` |
| Wrong password | “That email and password do not match an account.”, stayed on the form |
| Correct sign-in | returned to `/profile` |
| Mobile (390×844, DPR 2) | profile and auth screens reflow to a single column; header collapses sign-out to an icon |
| `prefers-reduced-motion: reduce` | auth screen renders normally with animations suppressed |
| Console | **0 errors / 0 uncaught exceptions** across the whole run |

Screenshots were captured at each step (light and dark sign-in, filled registration, profile before/after save, error state, mobile profile and sign-in, reduced motion) into a temporary directory for inspection. They are verification artifacts, not project files. After inspection, two refinements were made and re-verified: the focus underline is now accent-only instead of teal→violet, and the dark form column is lifted above the brand panel so the split composition reads. The mobile profile heading/Edit arrangement was also fixed.

## 8. Environment configuration

- `frontend/.env.local` (gitignored via `*.local`) now contains the two required variables with the **local stack’s** values:
  - `VITE_SUPABASE_URL=http://127.0.0.1:54321`
  - `VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_…` (publishable key only; no secret key anywhere).
- Without these two variables the app throws at startup by design; `.env.example` documents them.
- **Local stack startup caveat:** `npx supabase start` in the repository fails with CLI 3.5.0 because it validates the seven declared Edge Function entry points, which Phase 1 deliberately does not implement (`failed to read file: supabase/functions/admin-maintenance/index.ts`). The stack was therefore started from a temporary workdir outside the repository (`/tmp/sf-local`) using the same project id, with the function-free subset of the config and storage/studio/realtime excluded. No repository configuration or function file was created or changed. This is the same CLI-version mismatch already recorded as outstanding in Phase 0/T5.
- The repo-local stack could not simply be restarted: only its database container survived, and the restored volume made the storage service fail its migrations. That is environment state, not project state.

## 9. Outstanding issues

1. **Bundle size.** The single JS chunk is 666 kB (193 kB gzip). Route-level code splitting should come with the dashboard, not before.
2. **No automated end-to-end suite.** The browser run above was scripted ad hoc; Playwright against a preview deployment remains the plan’s eventual E2E path.
3. **Email-confirmation branch is not exercised live.** Local `enable_confirmations = false`; the “check your inbox” state is covered by unit tests only. Changing local auth config was out of scope.
4. **Sign-up duplicate-account path** is unit-tested against Supabase error codes, not reproduced against a live server.
5. **Theme switch exposes light/dark only.** The provider supports `system`, which is the default; the visible switch always stores an explicit choice. A three-way control is design polish, not required here.
6. **Avatar is a URL field.** No upload, no Storage bucket (out of scope), so a broken URL renders nothing.
7. **No password reset or email-change UI** — not part of T6.
8. **No profile-query caching layer.** The provider owns the profile; `updateProfile` returns the row and `applyProfile` applies it, so no extra fetch happens, but there is no TanStack Query entry for profiles yet.
9. **Session expiry** surfaces as `error` on the next resolved session; the UI offers a reload rather than a dedicated re-auth prompt.

## 10. Security and scope confirmation

- No service-role key, secret key or credential was referenced, added or built into the frontend; the publishable key is the only key present.
- No RLS policy, table, migration, trigger, RPC, Edge Function or Supabase config was added or modified; profile writes still rely on `profiles_update_own` for authorisation.
- No OAuth or additional identity provider. Email/password only.
- Authentication and session state still live solely in `AuthProvider`; forms call it and never Supabase directly, and no fake authentication, fake session or mock production data exists in application code (mocks are confined to tests).
- Inputs are validated with Zod before each request; Supabase Auth errors are mapped to fixed, safe copy and raw provider messages are never rendered.
- The route guards remain UX-only; the screens state that RLS is the enforcement boundary, and the verification run confirmed data survives through the real PostgREST/RLS path.
- React 19, TypeScript, Vite, TanStack Query, React Router and Zod retained; no dependency was added in T6.

**Not started:** dashboard, repository management, security findings, scan history, GitHub integration, AI remediation, T7 build-secret guard, T8, T9, T10, and any database or Edge Function work. The `/profile` route is the single protected screen and is not a dashboard shell.

Documentation relocation was not reversed; the authoritative plan was read and followed at `docs/archive/phase-1-plan.md`.
