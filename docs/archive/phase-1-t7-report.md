# Phase 1 · T7 Build-Output Secret Guard — Report

**Scope:** implement T7 from the Phase 1 plan — a guard over the built frontend bundle that
fails when a secret key, a service-role reference or an unapproved `VITE_` variable reaches
`dist/`. No new dependencies, no application behaviour change.

**Status:** complete and verified locally. CI steps are added but unverified until a commit
and remote exist.

---

## 1. What changed

### Guard rules (`scripts/lib/build-secret-checks.mjs`)

- `APPROVED_VITE_VARS` is exactly `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`.
  Any other `VITE_[A-Z0-9_]+` name found in the output is an error.
- `FORBIDDEN_MARKERS` (`service_role`, `SUPABASE_JWT_SECRET`) are matched
  case-insensitively, so an env name such as `VITE_SUPABASE_SERVICE_ROLE_KEY` is reported
  too.
- `SECRET_KEY_VALUE_PATTERN` (`sb_secret_` followed by at least 20 key characters) flags an
  inlined secret key value.
- `checkBuildDirectory()` walks the build directory recursively, scans every non-binary
  file (images, fonts, media and archives are skipped by extension), reports each file with
  a POSIX-style relative path, and fails — rather than passing silently — when the
  directory is missing or contains no text artifacts.

### CLI (`scripts/verify-build-secrets.mjs`)

`node scripts/verify-build-secrets.mjs [directory]` defaults to `frontend/dist`, prints
every violation and exits `1`; exits `0` with a one-line confirmation when clean.

### Wiring

- `package.json`: `verify:build-secrets`, `test:build-secrets`; the test is now part of
  `npm run check`.
- `.github/workflows/ci.yml`: the test runs before the build, then
  `npm run verify:build-secrets` runs immediately after `npm run build:frontend` in the
  `static` job.

## 2. The bare-prefix decision

The plan said "assert no `sb_secret_`". The first real run of the guard on the actual
bundle failed: `@supabase/supabase-js` itself ships the bare literal `sb_secret_` to
recognise the key format (`kv=e=>e.startsWith('sb_publishable_')||e.startsWith('sb_secret_')`).
A bare-prefix rule therefore fails on every correct build, and allowlisting vendored
strings would be brittle.

The rule was tightened to the secret key **value**: `sb_secret_` plus a long random tail,
which is what a real inlined key looks like. This is stricter in practice — a prefix alone
proves nothing, an actual key value proves a leak — and the offending value is never
printed, only the file that contains it.

## 3. Files

| File | Change |
| --- | --- |
| `scripts/lib/build-secret-checks.mjs` | **New.** Rules, text check and directory walker. |
| `scripts/verify-build-secrets.mjs` | **New.** CLI entry point. |
| `tests/build-secrets.test.mjs` | **New.** 11 tests. |
| `package.json` | Two scripts; `test:build-secrets` added to `check`. |
| `.github/workflows/ci.yml` | Guard test before the build and guard after it. |
| `frontend/src/app/router.test.tsx` | Two protected-route tests now await the lazy chunk (see §5). |

## 4. Verification

| Check | Result |
| --- | --- |
| `npm run test:build-secrets` | exit 0 — 11/11 tests |
| `npm run build:frontend` | exit 0 |
| `npm run verify:build-secrets` on the real `frontend/dist` | exit 0 — "Build output clean" |
| Guard negative path: synthetic `frontend/dist/leak.js` with a key-shaped value | exit 1, file named, value not echoed; fixture removed afterwards |
| `npm run check` (lint, both typechecks, config/health/secrets/client/build-secret tests, frontend tests, Deno check/lint/fmt) | exit 0 — 140 frontend tests across 15 files |

Failures found and fixed during verification:

1. The real bundle tripped the bare `sb_secret_` rule → rule changed to key value (§2).
2. Windows path separators appeared in messages → labels normalised to `/`.
3. `checkBuildText` originally used a case-sensitive marker list, so
   `VITE_SUPABASE_SERVICE_ROLE_KEY` produced a less useful message → markers are now matched
   case-insensitively.

## 5. Unrelated test repair

`npm run check` surfaced two pre-existing failures in `frontend/src/app/router.test.tsx`
("lands an authenticated user on the dashboard", "keeps the standalone profile page
protected"). Both queried with synchronous `getBy*` immediately after rendering a route whose
screen is now a lazily imported chunk, so the queries ran against an empty body. Both tests
now `await screen.findBy*` before asserting; the assertions themselves are unchanged. This
source was not otherwise modified.

## 6. Limitations

- The CI steps have not executed: the repository still has no commit or remote.
- The guard scans `frontend/dist` only. Other future build artifacts (an npm package, a
  GitHub Action bundle) would need their own invocation of the same module.
- Binary files are skipped by extension. A secret stored in an image would not be caught;
  that is outside the frontend's threat model, which is about inlined environment values.
- Build-output scanning cannot prove a value is not a secret-shaped string it has never
  seen; it catches the two key formats the platform uses and the service-role marker.
