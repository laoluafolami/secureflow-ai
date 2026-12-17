# Phase 1 — T3: Profile schemas and queries

- **Date:** 2026-12-10
- **Scope:** T3 only (`docs/reports/phase-1-plan.md` §4)
- **Status:** Complete. 39 unit tests pass; `npm run check` and the frontend production build pass. No database work. `ensureProfile()` reviewed read-only on 2026-12-10: no defect found.

## 1. Implementation summary

T3 adds the application data layer for `public.profiles`:

- **Validation at both boundaries.** Incoming create/update input is parsed with Zod before any request; rows returned by PostgREST are parsed with a separate row schema and must carry the signed-in user's own id.
- **Three query functions** on the shared browser Supabase client: `getProfile()`, `ensureProfile()`, `updateProfile()`. All database access goes through `lib/queries/profiles.ts`, per §6's "no Supabase calls in components" rule.
- **Identity is never caller-supplied.** Each function resolves the user id from `auth.getUser()` and never accepts a user id argument, so cross-user reads or writes cannot be expressed. RLS remains the enforcement boundary; no policy was added, relaxed or bypassed.
- **Idempotent creation.** `ensureProfile()` inserts with `onConflict: "id", ignoreDuplicates: true` (`ON CONFLICT DO NOTHING`), so repeated or concurrent calls cannot duplicate or overwrite a row. Creation never updates; changes go through `updateProfile()`.
- **One error type.** Every failure surfaces as `ProfileQueryError` with a stable `code`, a safe display message, and the original Supabase error as `cause`. Raw database/auth messages are never surfaced.

No Edge Function, migration, trigger, `SECURITY DEFINER` function, RPC or DELETE path was added.

## 2. Files created or modified

| File | Change |
|---|---|
| `frontend/src/lib/schemas/profile.ts` | New Zod schemas, limits and inferred types. |
| `frontend/src/lib/queries/profiles.ts` | New `getProfile`, `ensureProfile`, `updateProfile`, `ProfileQueryError`. |
| `frontend/src/lib/schemas/profile.test.ts` | New: 17 schema tests. |
| `frontend/src/lib/queries/profiles.test.ts` | New: 22 query tests with a mocked client. |
| `frontend/vite.config.ts` | `defineConfig` now comes from `vitest/config`; added the `test` block (`environment: "node"`, `src/**/*.test.ts[x]`). |
| `frontend/package.json` / `frontend/package-lock.json` | Added `zod@^4.6.7` (runtime) and `vitest@^5.1.2` (dev); added `test: "vitest run"`. |
| `package.json` | Added `test:frontend`; added it to `check` between `test:supabase-client` and the Deno checks. |
| `docs/reports/phase-1-t3-report.md` | This report, with the verification outcome in §4.1. |

No existing source file other than `vite.config.ts` was edited. No T2 migration, RLS policy or pgTAP file was touched.

## 3. Zod schemas and TypeScript types

`frontend/src/lib/schemas/profile.ts`:

| Export | Purpose |
|---|---|
| `DISPLAY_NAME_MAX_LENGTH = 80` | Product limit on `display_name` (the column is unbounded `text`). |
| `AVATAR_URL_MAX_LENGTH = 2048` | Upper bound for a stored avatar link. |
| `profileIdSchema` | `z.uuid()`. |
| `profileRowSchema` | `{ id: uuid, display_name: string \| null, avatar_url: string \| null }` — the exact PostgREST row; missing keys are rejected, `null` is accepted. |
| `displayNameSchema` | Trimmed, 1–80 characters, non-blank; custom messages. |
| `avatarUrlSchema` | Trimmed, ≤ 2048 characters, then `z.httpUrl()` so only absolute `http`/`https` URLs pass (`ftp:`, `javascript:`, relative paths fail). |
| `profileCreateSchema` | `{ display_name?, avatar_url? }`, both nullable/optional (columns are nullable); unknown keys are stripped, never stored. |
| `profileUpdateSchema` | Same fields, `.refine()` requiring at least one known key, so an empty or unknown-only patch is rejected. |
| `Profile`, `ProfileCreateInput`, `ProfileUpdateInput` | `z.infer` types — the single source of profile TypeScript types. |

Validation is app-level only; no DB constraint was added.

## 4. Query functions

`frontend/src/lib/queries/profiles.ts` (all default to the shared `supabase` client; a client parameter exists for tests and future reuse):

- **`getProfile(): Promise<Profile | null>`** — resolves the user id from `auth.getUser()`, selects `id, display_name, avatar_url` filtered by that id, and returns `null` when no row exists. The returned row is schema-parsed; a row whose `id` differs from the session user is rejected as `invalid_data`.
- **`ensureProfile(input = {}): Promise<Profile>`** — validates input, resolves the session id, always inserts `{ id: userId, …suppliedFields }` with `onConflict: "id", ignoreDuplicates: true`, then re-reads and returns the profile. The re-read is required because `ON CONFLICT DO NOTHING` returns no row on conflict. Absent optional fields are omitted from the payload so the columns stay `null` rather than receiving `undefined`.
- **`updateProfile(input): Promise<Profile>`** — validates input and requires at least one field, builds a patch containing only supplied keys (including an explicit `null`), updates `.eq("id", userId)`, requests the updated representation, and schema-parses it. Zero affected rows ⇒ `profile_not_found`.
- **`ProfileQueryError`** — `code` is one of `not_authenticated | invalid_input | query_failed | invalid_data | profile_not_found`. Auth errors and missing/malformed sessions become `not_authenticated`; PostgREST errors become `query_failed` with "Unable to load/create/update your profile." or, for `42501`, "You do not have permission to access this profile."; a shape or ownership mismatch becomes `invalid_data`; a missing row after a write becomes `profile_not_found`. The raw error is attached as `cause` only.

### 4.1 `ensureProfile()` verification (2026-12-10, read-only review)

Reviewed against the installed `@supabase/postgrest-js` source and type declarations, not from memory.

| Question | Finding |
|---|---|
| Method used | **`.upsert()`**, not `.insert()`: `.upsert(row, { onConflict: "id", ignoreDuplicates: true }).select("id").maybeSingle()`. |
| Options supported | **Yes.** `upsert(values, { onConflict?, ignoreDuplicates?, count?, defaultToNull? })` is the documented signature. The implementation sets `Prefer: resolution=ignore-duplicates` and `on_conflict=id`; PostgREST maps that to `INSERT … ON CONFLICT (id) DO NOTHING`. |
| Repeated calls preserve the row | **Yes.** `DO NOTHING` performs no update, so an existing `display_name` / `avatar_url` is never overwritten. Creation-only semantics match the doc comment. |
| Concurrent calls | **Yes.** The primary key on `id` plus `DO NOTHING` means a second concurrent insert blocks, then is discarded; it cannot merge or overwrite. (`resolution=merge-duplicates`, which would overwrite, is not used.) |
| No-row-returned handling | **Correct.** `DO NOTHING` yields no returned row, so `.maybeSingle()` resolves `{ data: null, error: null }`. The implementation destructures only `error` from the upsert and then re-reads through `getProfile()`, which validates ownership and shape; a still-absent row raises `profile_not_found`. |
| Do the 22 tests verify it | **Partially, and honestly so.** The `ensureProfile` tests assert the exact method payload (`{ id, display_name }` / `{ id }`), the exact options (`{ onConflict: "id", ignoreDuplicates: true }`), zero `update` calls, two inserts across two calls, error wrapping, validation-before-request, and the `profile_not_found` path. Because the client is mocked, they prove the app's call contract, not PostgreSQL's conflict resolution; that DB-level guarantee is enforced by the unique key and was not re-tested here. |

**Outcome:** no defect found; no source, test, migration or policy change was made.

## 5. Tests executed and results

Commands run from the repository root unless noted.

| Check | Result |
|---|---|
| `npx vitest run` (in `frontend/`) | **PASS** — 2 files, **39/39 tests** |
| — `src/lib/schemas/profile.test.ts` | PASS — 17/17 |
| — `src/lib/queries/profiles.test.ts` | PASS — 22/22 |
| `npm run check` | **PASS** — exit 0: lint, shared + frontend typechecks, Supabase config verification, 8 + 14 + 9 + 5 Node tests, 39 frontend tests, Deno check/lint/fmt |
| `npm run build:frontend` | **PASS** — `tsc --noEmit` + Vite build, 16 modules, `dist/` produced |
| `npm run check` (verification re-run) | **PASS** — exit 0, 39/39 frontend tests |
| `npm run build:frontend` (verification re-run) | **PASS** — exit 0, 16 modules |
| `npm run test:db` | **Not re-run** — no database file changed; T2's green result stands (15/15) |

Coverage by requirement:

- **Valid profile data:** complete row, nullable columns, trimmed names, http/https avatars, partial create/update.
- **Invalid profile data:** blank/whitespace and >80-character names, non-http(s)/relative/gigantic avatar URLs, malformed row id, missing row column.
- **Missing or invalid optional fields:** `{}` accepted for creation, absent fields omitted from the insert payload, present-but-invalid fields rejected, `null` accepted, unknown keys stripped (and an unknown-only update rejected).
- **Profile retrieval:** own row returned; `null` when absent; row belonging to another user rejected; no session and unverifiable session rejected; PostgREST error wrapped.
- **Profile creation:** own id + supplied name inserted with `ignoreDuplicates`; id-only payload by default; two consecutive calls perform two inserts and zero updates; insert error wrapped; missing row after insert fails safely; no session rejected.
- **Profile updates:** own id filter, persisted value returned, only supplied fields sent (including explicit `null`), empty/invalid input rejected before any request, zero-row update rejected, RLS (`42501`) mapped, no session rejected.
- **Supabase error handling:** every error path asserts `ProfileQueryError`, its `code`, a safe message that does not contain the raw database text, and (for query failures) the preserved `cause`.

The mock replaces only the shared client module; assertions cover the requested table, columns, filters, insert payload/options, and absence of unintended update calls.

## 6. Outstanding issues and limitations

1. **No live-stack integration test.** T3's tests use a mocked client, as the plan specifies; no request was executed against PostgREST. The database-side guarantees are already proven by T2's pgTAP suite (15/15), and an authenticated integration test needs a real session/JWT, which belongs to T9's auth-negative work rather than T3. This is why §4.1's conflict-resolution findings rest on the client source and PostgREST semantics rather than an executed request.
2. **The default `client = supabase` path is not exercised.** Tests always inject a fake, and the real module is mocked at import, so client construction/import behaviour is covered only by T1's config tests.
3. **Application-level limits.** `display_name` ≤ 80 and avatar URL rules exist only in Zod; a direct API caller is bounded by RLS (own row only) but not by these lengths. Enforcing them in PostgreSQL would need a new migration, deliberately out of scope.
4. **`ensureProfile` makes two requests** (insert, then re-read). It is correct and idempotent, but not atomic; a read immediately after a concurrent delete would fail safely with `profile_not_found`.
5. **No caching/query integration.** TanStack Query, cache keys and sign-out cache clearing are T4; nothing here is wired into a component or provider.
6. **No integration into the app.** `dist/` still contains 16 modules; `profiles.ts` is not imported by the placeholder app, so the bundle does not yet include Zod or the queries.
7. **Vitest only.** Testing Library/jsdom were not added: T3 has no components, so they would be unused dependencies until T5/T6.
8. **Docs relocation observed during verification.** Every `docs/*.md` file (including `phase-1-plan.md` and the earlier reports) was moved into `docs/archive/` by something outside this task at 08:45 on 2026-12-10; `docs/reports/` was left empty. This report was written back to `docs/reports/phase-1-t3-report.md`, the path the plan and this task reference, and the archived snapshot at `docs/archive/phase-1-t3-report.md` was left untouched.

## 7. Security restrictions respected

- Only the publishable client is used; the service-role key is never referenced, imported or required.
- No RLS bypass: every read/write runs on the user's own JWT, filtered by `id = auth.uid()`; no RPC, `SECURITY DEFINER` function, database trigger or policy change.
- No DELETE operation exists in the code or queries.
- Cross-user access is impossible by construction (no caller-supplied id) and additionally rejected at the data boundary if the server ever returned another user's row.
- No new Edge Function; the seven-function invariant is untouched.
- Input is validated before requests; error messages are safe and raw Supabase errors are retained only as `cause`.
- React remains 19; the only new dependencies are the approved Zod stack item and Vitest as a dev dependency, both required by the plan.
- No existing T2 database test was modified, and no T2 defect was found.

## 8. Scope confirmation

T4 and all later tasks were not started. No session lifecycle provider, auth context, router, protected routes, sign-in/sign-up UI, organisation, repository, migration, or Edge Function work was performed.
