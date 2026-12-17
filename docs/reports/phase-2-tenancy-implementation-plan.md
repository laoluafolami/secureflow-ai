# Phase 2 — Tenancy implementation plan (organisations, roles, RLS)

- **Date:** 2026-12-10
- **Revision:** 2 — incorporates the eleven project-owner decisions recorded in `docs/reports/phase-2-tenancy-decisions-report.md`
- **Scope:** Revision 3.2 §18 Phase 2 only, plus the §7.7 controls that Phase 2 makes real
- **Mode:** documentation only. No code, migration, RLS, test, configuration or dependency was changed.
- **Authority:** `docs/archive/architecture-review-v3.2.md`, `AGENTS.md` and the owner decisions. Where those documents are silent, the owner decision is cited; where a decision conflicts with an explicit requirement, §8 records the conflict and the task is blocked rather than invented.

## 1. Starting point

Phase 1 is complete and local gates pass. Relevant existing state:

| Area | Current state |
|---|---|
| Migrations | `20261209000000_create_public_health.sql`, `20261209010000_create_public_profiles.sql` — no `organisations`, no `organisation_members`, no `audit_logs`, no `app` schema |
| pgTAP | `supabase/tests/rls/profiles_test.sql` (12 assertions), `anon_privileges_test.sql` (3) — no cross-tenant matrix yet |
| Edge Functions | Seven configured in `supabase/config.toml`, none implemented; only `_shared/schema/version.ts` exists |
| CI | `database` job runs `supabase start` → `supabase migration up` → `supabase test db` → `npm run test:auth` |
| Frontend | Auth + profile complete; dashboard has six screens but **no organisation context**; `SettingsPage.tsx` already renders a disabled organisation section with a "Create organisation" button placeholder |
| CI assertions | `anon` privileges asserted (T8); **no assertion yet** that every `public` table has RLS and ≥1 policy, or that every view is `security_invoker` |
| ADRs | 0003 Accepted for Decisions 1–3; Decision 2 forbids a `SECURITY DEFINER` provisioning function — see §8.1 |

## 2. Approved decisions (summary)

| # | Decision | Status | Affects |
|---|---|---|---|
| 1 | Personal organisation created through `public.create_organisation()` invoked after profile provisioning; identity from `auth.uid()`; no signup trigger | **Approved in principle — implementation blocked, see §8.1** | P2.4, P2.5 |
| 2 | `status ∈ active \| invited \| suspended \| removed`; only `active` grants access; invitations deferred | Approved | P2.2 |
| 3 | `viewer = 1`, `developer = 2`, `security_manager = 3`, `admin = 4`, `owner = 5`; unknown fails closed; rank never replaces explicit permission checks | Approved | P2.1 |
| 4 | Multiple owners allowed; last active owner cannot be removed or demoted; ownership transfer is an explicit authorised operation | Approved | P2.8 |
| 5 | Unique slugs with a random suffix; slugs are identifiers, never credentials | Approved | P2.2, P2.4 |
| 6 | Soft deletion via `deleted_at`; deleted organisations inaccessible; no hard delete in normal workflows | Approved | P2.2, P2.4 |
| 7 | Selected organisation persisted locally, validated against membership on load, defaulting to the personal organisation; tenant-scoped caches cleared on switch and sign-out | Approved | P2.6 |
| 8 | Invitations and email deferred; `org-membership` is not implemented merely because it is configured | Approved | sequencing |
| 9 | Minimum append-only audit logging for administrative/security-sensitive organisation actions, scope defined in §3.3 | Approved | P2.3 |
| 10 | Profiles stay self-only; no co-member widening in this phase | Approved | no task |
| 11 | No application-enforced member limit | Approved | no task |

## 3. Requirement register

### 3.1 Organisation creation and ownership

**Supported by the sources:**

- `organisations(id, name, slug UNIQUE, is_personal, created_by, deleted_at)` — §7.4.
- Creation is an RPC, not a direct table write: "Organisation creation / membership — `public.create_organisation()` RPC; Auth invite via `org-membership`" — §2.2.
- Browser access: `organisations` gets `SELECT` plus "limited (`admin`+)", with writes via RPC — §7.5 write-posture table.
- Phase 2 introduces "`organisations` (personal org on signup)" — §18 Phase 2.

**Resolved by owner decision 4:** multiple owners are permitted; the last active owner cannot be removed or demoted; transfer requires an explicit authorised operation. **Decision 5:** slugs are unique with a random suffix and carry no authority — RLS and every RPC resolve tenancy by `org_id`, never by slug. **Decision 6:** `deleted_at` is a soft delete; deleted organisations are inaccessible and no normal workflow hard-deletes them.

**Still a source conflict:** `create_organisation()` must write to `organisation_members`, whose browser posture is `SELECT` only (§7.5), so it needs elevated rights; but `AGENTS.md` §4 requires every `SECURITY DEFINER` function to verify tenant membership, and no membership exists at creation. §8.1.

### 3.2 `organisation_members` structure and constraints

**Supported:** `organisation_members(org_id, user_id, role, status, PK(org_id,user_id))` — §7.4. `app.is_member()` requires rows with `status = 'active'` — §7.3. Browser access is `SELECT`; writes go through the `org-membership` function or an RPC — §7.5.

**Resolved by owner decision 2:** the vocabulary is `active`, `invited`, `suspended`, `removed`; only `active` grants access. Because the primary key is `(org_id, user_id)`, a `removed` row is retained: rejoining reactivates the existing row instead of inserting a second one. No invitation may be created in Phase 2, so `invited` is schema-only.

### 3.3 Audit logging (minimum scope for Phase 2)

`audit_logs` is defined in §7.4 with columns `(id, org_id, actor_type, actor_id, action, target_type, target_id, ip, user_agent, metadata jsonb, created_at)`, is **append-only**, is readable by `admin`+ and receives "inserts only from RPCs" — §7.5. `AGENTS.md` §4 requires important security and administrative activity to be recorded.

**Resolved by owner decision 9 — minimum scope, no UI, no retention job in Phase 2:**

| Event | Written by | Target |
|---|---|---|
| `organisation.created` | `create_organisation()` | organisation |
| `organisation.deleted` | soft-delete RPC | organisation |
| `organisation_member.role_changed` | role-change RPC | membership |
| `organisation_member.suspended` | suspension RPC | membership |
| `organisation_member.removed` | removal RPC | membership |
| `organisation_member.reactivated` | rejoin/reactivation RPC | membership |
| `organisation.ownership_transferred` | explicit transfer RPC | organisation |

- Columns: `org_id` is `NOT NULL` in Phase 2 — no platform-level rows, so no null-tenant row can exist to leak across tenants. `actor_type = 'user'`, `actor_id = (select auth.uid())`, written by the RPC and never accepted from the caller.
- `ip` and `user_agent` stay `NULL`: a PostgREST RPC call does not expose request headers. Recorded as a limitation, not faked.
- Grants: `select` to `authenticated` only, gated by an `app.is_member(org_id, 'admin')` policy; **no** `insert`/`update`/`delete` grant to any browser role; inserts happen inside the `SECURITY DEFINER` RPC that owns the action, so no separate audit function is needed.
- No viewer UI (Phase 8, §18) and no retention sweep (Phase 10, §7.6 says 12 months) — recorded as deferred, and the table grows unbounded but slowly in Phase 2.

### 3.4 The five approved roles and ranking

**Supported:** `role ∈ owner|admin|security_manager|developer|viewer` — §7.4. Minimum roles per action: `findings` writes need `developer`+ and policy publication needs `security_manager`+ — §7.5; `audit_logs` reads need `admin`+ — §7.5.

**Resolved by owner decision 3:** `viewer = 1`, `developer = 2`, `security_manager = 3`, `admin = 4`, `owner = 5`; unknown roles fail closed; numeric rank must not replace the explicit per-action checks the architecture requires. Therefore rank answers "at least this role", and each RPC still names the permission it needs (for example `admin`+ for member administration, `security_manager`+ for policy publication).

### 3.5 `app.is_member()` and `app.role_rank()`

**Supported, with an exact body for `is_member` (§7.3):**

```sql
create function app.is_member(p_org uuid, p_min_role text default 'viewer')
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.organisation_members m
    where m.org_id = p_org
      and m.user_id = (select auth.uid())
      and m.status = 'active'
      and app.role_rank(m.role) >= app.role_rank(p_min_role)
  );
$$;

revoke all on function app.is_member(uuid, text) from public, anon;
grant execute on function app.is_member(uuid, text) to authenticated;
```

- `app` is **not** exposed through PostgREST, partly so a client cannot call `is_member()` to probe membership — §7.3.
- Policies reference `app.is_member(...)` and nothing else — §7.3.
- `AGENTS.md` §4 adds: every `SECURITY DEFINER` function verifies tenant membership itself, pins `set search_path = ''`, and has `execute` revoked from `public` and `anon`.

**Resolved by owner decision 3 for `role_rank`:** the table above, `immutable`, unknown or `NULL` input returns `NULL`. A `NULL` rank makes `>=` evaluate to `NULL`, so `is_member` returns false — fail closed for both a member with a corrupted role and a caller passing an unapproved minimum role.

### 3.6 Organisation-level RLS

**Supported:** RLS enabled in the creating migration; every `public` table has RLS and ≥1 policy; `USING (true)` banned outside enumerated reference tables; views `security_invoker` — §7.7 items 1–4, `AGENTS.md` §4. CI asserts those properties — §7.7 item 2, §18 Phase 2 acceptance. Browser reads `organisations` and `organisation_members`; writes go through RPC/function — §7.5. The cross-tenant pgTAP matrix is a **release blocker** — §7.7 item 6, §15.

**Resolved by owner decisions 2, 6, 10:** SELECT policies must additionally exclude `deleted_at is not null` organisations and must not widen `profiles`. No `invited`, `suspended` or `removed` member is treated as a member.

### 3.7 Personal organisation provisioning

**Supported:** Phase 2 includes "personal org on signup" — §18; `organisations.is_personal` exists — §7.4.

**Resolved by owner decision 1:** no signup trigger; the approved `public.create_organisation()` RPC is called after successful profile provisioning, derives identity from `auth.uid()`, and creates the organisation and owner membership atomically. Idempotency must be enforced in the database (a repeat call returns the existing personal organisation rather than inserting a second), not only in the client. **Blocked on §8.1.**

### 3.8 Organisation switching

**Supported:** query keys are tenant-scoped (`['org', orgId, 'findings', …]`) and the cache **must** be cleared on sign-out and org switch — §6, called "a data-leak-shaped bug" if stale. The frontend is structured with `features/organisations/` — §6.

**Resolved by owner decision 7:** the selection is persisted locally, re-validated against membership when loaded, and falls back to the personal organisation when the stored value is invalid; tenant-scoped caches are cleared on switch and sign-out. The stored id is untrusted input: it may only choose which tenant to *ask about*, never grant access — RLS decides.

### 3.9 Cross-tenant security tests

**Supported:** pgTAP: "every table × role × tenant → zero rows; every `SECURITY DEFINER` RPC as a non-member → denied; every table/view asserted to have RLS / `security_invoker`" — §15. Release blocker — §15, §7.7 item 6. Phase 2 acceptance: "pgTAP matrix green for every table × role × tenant; CI asserts no table/view lacks RLS; cross-tenant read returns zero; role matrix enforced and tested" — §18.

**Resolved by owner decision 9:** `audit_logs` joins the matrix (cross-tenant read zero; non-`admin` member reads zero; no write privilege).

### 3.10 Required Edge Functions

**Supported:** `org-membership` is in the seven-function inventory: browser trigger, `verify_jwt = true`, service role yes, low CPU — §2.1; its stated purpose is `auth.admin.inviteUserByEmail` — §8. Organisation creation and role changes do **not** need a function: they are RPCs — §2.2, §7.5. Adding an eighth function requires written justification; CI asserts the count — `AGENTS.md` §4, §2.1.

**Resolved by owner decision 8:** invitations are deferred and `org-membership` is not implemented in Phase 2. The seven-entry configuration is preserved unchanged, so `scripts/verify-supabase-config.mjs` keeps passing. Note: that script asserts the seven *configured* entries and that `app` is absent from `api.schemas`; it does **not** count `supabase/functions/*/index.ts` directories, which §2.1 also asks for. That gap pre-dates Phase 2 and is untouched here.

### 3.11 Restrictions to preserve

- RLS enabled in the same migration; ≥1 policy; `USING (true)` banned; views `security_invoker`; `anon` holds no table privileges — §7.7, `AGENTS.md` §4.
- Every `SECURITY DEFINER` function: verify membership, `set search_path = ''`, revoke `execute` from `public` and `anon` — `AGENTS.md` §4 — subject to the creation-path conflict in §8.1.
- Service-role key limited to five named functions; `ai-assist` and `ingest-token` excluded — §8, `AGENTS.md` §4.
- Publishable key only in the browser; no service-role string in `dist/` — §5.2, `AGENTS.md` §4.
- Record important security and administrative activity — `AGENTS.md` §4.
- pgTAP matrix, redaction fuzz and ingest CPU test are release blockers — `AGENTS.md` §4 (the latter two belong to later phases).
- No destructive database commands, no hosted connections, no new paid service — `AGENTS.md` §9, §10.
- CI job order stays: `supabase start` → migrations → pgTAP → auth negatives — `.github/workflows/ci.yml`.

## 4. Task sequence

Nine small tasks. Each is independently reviewable, and each must leave `npm run check`, `npm run test:db` and `npm run test:auth` green. No task starts before the previous one is approved.

| Old | New | Task |
|---|---|---|
| P2.1 | **P2.1** | `app` schema and `app.role_rank()` |
| P2.2 | **P2.2** | Tenancy tables, RLS and `app.is_member()` |
| — | **P2.3** | `public.audit_logs` (append-only) — new, from decision 9 |
| P2.3 | **P2.4** | `public.create_organisation()` RPC — **blocked, §8.1** |
| P2.4 | **P2.5** | Personal organisation provisioning |
| P2.5 | **P2.6** | Organisation queries, context and cache isolation |
| P2.6 | **P2.7** | Organisation switcher UI |
| P2.7 | **P2.8** | Membership administration and the role matrix |
| P2.8 | **P2.9** | Cross-tenant matrix, CI RLS assertion and documentation |

### P2.1 — `app` schema and `app.role_rank()`

- Create schema `app` (not added to `api.schemas`), revoke usage from `public`/`anon`.
- Implement `app.role_rank(text) returns integer`, `immutable`, `set search_path = ''`, **not** `SECURITY DEFINER`, mapping `viewer=1, developer=2, security_manager=3, admin=4, owner=5` and returning `NULL` for anything else, including `NULL`.
- `execute` revoked from `public` and `anon`, and not granted to `authenticated`: only `app.is_member()` (running as its definer) and policies need it, and not granting it removes a membership-probing surface (§7.3).
- **Acceptance:** schema exists and is not API-exposed; the five ranks match the decision exactly; unknown and `NULL` return `NULL`; `npm run verify:supabase` still passes (seven configured functions, `app` not exposed).
- **Tests:** pgTAP `supabase/tests/rpc/role_rank_test.sql` — strict ordering of all five roles, exact integers, unknown/null/empty input, `anon` and `authenticated` cannot execute.
- **Depends on:** nothing. **Risk:** the rank mapping is a security-sensitive constant and must be pinned by a test, not by convention.

### P2.2 — Tenancy tables, RLS and `app.is_member()`

- One migration: `public.organisations` (`id`, `name`, `slug UNIQUE`, `is_personal`, `created_by`, `deleted_at`, `created_at`) and `public.organisation_members` (`org_id`, `user_id`, `role`, `status`, timestamps, `PK(org_id,user_id)`, FK to `organisations` and `auth.users`, `CHECK` constraints on `role` (five values) and `status` (`active|invited|suspended|removed`)). Enable RLS in the same migration.
- Grants: `select` to `authenticated` on both; **no** insert/update/delete to any browser role (writes are RPC-only, §7.5); nothing to `anon`/`public`.
- Policies, all via `app.is_member(...)` and nothing else (§7.3): `organisations` visible only when the organisation is not soft-deleted and the caller is an `active` member; `organisation_members` visible only to `active` members of a non-deleted organisation.
- Implement `app.is_member(uuid, text)` verbatim from §7.3 with the required revokes.
- **Acceptance:** both tables have RLS and ≥1 policy; `anon` holds nothing; a non-member selects zero rows from both; a member selects their organisation and that organisation's member rows only; a soft-deleted organisation is invisible to its own members; `invited`/`suspended`/`removed` rows grant no access; `role_rank` returning `NULL` denies access.
- **Tests:** pgTAP `organisations_test.sql` + `organisation_members_test.sql` — structure, RLS enabled, policy count, `anon` privileges empty, each of the four statuses against `is_member`, each of the five roles against a minimum-role call, cross-tenant zero-row reads, deleted-organisation invisibility.
- **Depends on:** P2.1. **Risks:** policy recursion (avoided because `is_member` is `SECURITY DEFINER`); a missing grant causing silent zero-row reads; the `deleted_at` filter being applied to `organisations` but forgotten on `organisation_members`.

### P2.3 — `public.audit_logs` (append-only)

- Create `public.audit_logs` with the §7.4 columns; `org_id NOT NULL` in Phase 2; `created_at` defaulting to `now()`; RLS enabled in the same migration.
- Grants: `select` to `authenticated` only; **no** `insert`/`update`/`delete` to `public`, `anon` or `authenticated`. Inserts happen only inside the `SECURITY DEFINER` RPCs of P2.4 and P2.8.
- Policy: `select` using `app.is_member(org_id, 'admin')` (§7.5: `admin`+).
- **Acceptance:** append-only is enforced by privileges, not by convention — `authenticated` UPDATE and DELETE raise `42501`; a `developer` reads zero rows; an `admin` reads only their own organisation's rows; a non-member reads zero.
- **Tests:** pgTAP `audit_logs_test.sql` — RLS enabled, policy count, no write grants, cross-tenant zero, role matrix (`owner`/`admin` see rows, `security_manager`/`developer`/`viewer` do not), and one inserted row per P2.4/P2.8 event once those exist.
- **Depends on:** P2.2. **Risks:** an accidental `insert` grant making the log forgeable; a policy that omits `org_id` filtering.

### P2.4 — `public.create_organisation()` RPC — **BLOCKED**

**Do not implement until §8.1 is resolved.** The decision is approved in intent, but the required function attribute conflicts with `AGENTS.md` §4 and ADR 0003 Decision 2, and that conflict must be settled by the owner in writing, not by the implementer.

Planned shape once unblocked:

- Identity from `(select auth.uid())` only; the caller cannot supply `created_by`, `is_personal`, `role` or `status`.
- Validates `name` and generates a unique slug (owner decision 5: random suffix, retried on collision, never used for authorisation).
- Inserts the organisation and the creator's `owner`/`active` membership in one transaction and writes `organisation.created` to `audit_logs`.
- Soft-delete RPC is part of this task (owner decision 6): sets `deleted_at`, requires `admin`+ membership, writes `organisation.deleted`. No hard delete.
- **Acceptance:** creator becomes `owner`; another user sees zero rows; a direct table insert by `authenticated` is refused; `anon` cannot execute; an empty or over-long name is rejected; slug collision is retried and never trusted for access.
- **Tests:** pgTAP `create_organisation_test.sql` — success, atomic owner row, audit row written, non-member visibility zero, direct-write refusal, `anon` denial, invalid input, soft delete hides the organisation from its own members.
- **Depends on:** P2.2, P2.3. **Risks:** privilege escalation if any role/identity input is trusted; a partially created organisation if the transaction is not single-statement.

### P2.5 — Personal organisation provisioning

- Call the approved RPC after successful profile provisioning in `AuthProvider`, idempotently.
- Idempotency is enforced in the database (owner decision 1): at most one `is_personal` organisation per creator, by unique constraint or guarded insert, so a concurrent or repeated call cannot create a second.
- **Acceptance:** a new user ends with exactly one `is_personal` organisation and an `owner`/`active` membership; a repeat call is a no-op returning the same id; a failure surfaces a safe message and never blocks sign-out; provisioning is not retried in a loop.
- **Tests:** pgTAP idempotency (two calls → one row); mocked provider test that provisioning runs once per session; live negative only if the mechanism stays RPC-based.
- **Depends on:** P2.4. **Risk:** duplicate personal organisations under concurrency if uniqueness lives only in the client.

### P2.6 — Organisation queries, context and cache isolation

- `frontend/src/lib/queries/organisations.ts` + Zod schemas; `features/organisations/` provider exposing the selected organisation and the caller's role.
- Tenant-scoped query keys (`['org', orgId, …]`); clear the cache on org switch, sign-out and user change (§6, owner decision 7).
- Persist the selected organisation locally; on load, validate it against the membership list and fall back to the personal organisation when invalid or absent; treat the stored value as untrusted input.
- **Acceptance:** no Supabase call outside `lib/queries/`; switching organisations empties the previous tenant's cache; sign-out clears everything; an invalid stored selection never produces a query for a foreign tenant and falls back cleanly.
- **Tests:** Vitest with a mocked client — persistence, validation, fallback, cache clear on switch and sign-out, stale-response guard; existing `AuthProvider` tests unchanged.
- **Depends on:** P2.5. **Risk:** the stale-cache class of bug §6 names explicitly.

### P2.7 — Organisation switcher UI

- Accessible switcher in the dashboard shell (organisation name, role badge, "Create organisation" action), plus an empty state on `SettingsPage` replacing the disabled placeholder.
- No changes to the sidebar collapse control or authentication behaviour.
- **Acceptance:** keyboard navigable, labelled, visible focus, closes on Escape/outside click; switching updates the dashboard without a full reload; the zero-organisation state offers creation; a deleted or lost-membership organisation disappears.
- **Tests:** RTL — open/close, Escape, outside click, selection callback, empty state, reduced motion respected.
- **Depends on:** P2.6. **Risk:** the UI drifting into the security path — visibility is cosmetic, RLS still decides.

### P2.8 — Membership administration and the role matrix

- RPCs for role change, suspension, removal and reactivation, plus the explicit ownership-transfer operation — architecture fixes only `create_organisation` (§2.2), so these names are implementation choices.
- Enforce (owner decisions 2, 3, 4): only `admin`+ may administer members (an `owner` may act on an `admin`); nobody may raise their own role; only `owner` may transfer ownership; the **last active owner** cannot be removed, demoted or suspended; a `removed` member reactivates their existing row rather than inserting a second; `admin`+ cannot grant `owner` except through transfer.
- Every change writes its `audit_logs` row in the same transaction (P2.3).
- **Acceptance:** every role × action combination behaves per this matrix; denied actions change nothing and write no audit row; each permitted action writes exactly one audit row; the last-owner guard blocks demotion and removal; no path sets `status`/`role` from a client-supplied value.
- **Tests:** pgTAP `role_matrix_test.sql` — owner/admin/security_manager/developer/viewer × change role/suspend/remove/reactivate/read; self-promotion denied; privilege escalation denied; last-owner protection; cross-tenant denial; audit row count per action.
- **Depends on:** P2.2, P2.3, P2.4. **Risks:** privilege escalation through a permissive RPC; lockout by removing the only owner; two concurrent demotions leaving zero owners (test sequentially and guard with row locking).

### P2.9 — Cross-tenant matrix, CI RLS assertion and documentation

- Add `supabase/tests/rls/tenancy_test.sql` enumerating every tenancy table (`organisations`, `organisation_members`, `audit_logs` and `profiles`) × tenant × role.
- Add a CI check asserting every `public` table has RLS and ≥1 policy, and every view is `security_invoker` (§7.7 item 2) — currently absent.
- Update the database job and write the Phase 2 report.
- **Acceptance:** matrix green; the new assertion fails on a deliberately unprotected fixture; `npm run test:db`, `test:auth` and `check` all exit 0; the configured function count stays seven; no new Edge Function.
- **Tests:** the matrix itself, plus a negative fixture proving the CI assertion is not vacuous.
- **Depends on:** all previous. **Risks:** matrix runtime growth; a vacuous assertion (must be proven with a seeded failure).

## 5. Cross-cutting test plan

| Layer | What | Where |
|---|---|---|
| pgTAP | structure, RLS enabled, policy presence, `anon` privileges, `is_member`/`role_rank`, all four statuses, cross-tenant zero rows, RPC as non-member, append-only audit | `supabase/tests/rls/`, `supabase/tests/rpc/` |
| Role matrix | five roles × read/write/administrative actions, last-owner guard | `supabase/tests/rpc/role_matrix_test.sql` |
| Frontend unit | org context, local persistence and validation, cache clearing, switcher interaction | Vitest + RTL, mocked client |
| Live auth | unchanged T9 suite must stay green | `tests/auth-negative.integration.test.mjs` |
| Static | lint, typechecks, config validator (seven functions), build-secret guard | `npm run check` |

## 6. Dependencies and sequencing

```
P2.1 → P2.2 → P2.3 → P2.4 (BLOCKED, §8.1) → P2.5 → P2.6 → P2.7
                    └→ P2.8
P2.9 after P2.2 (grows with each table) and must be complete before Phase 2 is accepted
```

## 7. Security risks

| Risk | Mitigation required |
|---|---|
| Missing membership check in a `SECURITY DEFINER` RPC | Every RPC takes `org_id`, derives the actor from `auth.uid()`, and is tested as a non-member |
| Privilege escalation via role updates | Server-side rank comparison; self-promotion denied; no client-supplied actor, role or status |
| Removing or demoting the last owner | Explicit guard in the RPC plus a pgTAP case (decision 4) |
| Two concurrent demotions leaving zero owners | Row lock on the organisation's owner rows in the same transaction |
| Stale tenant cache after switching | Cache cleared on switch and sign-out; tenant-scoped keys; stored selection re-validated |
| Duplicate personal organisations | Database-enforced uniqueness, not a client check (decision 1) |
| Deleted organisation still readable | `deleted_at` filter in the `organisations` policy **and** the `organisation_members` policy; test both |
| Slug enumeration or slug used as authority | Random suffix; every lookup and policy keyed on `org_id`; slug never a credential (decision 5) |
| Forgeable audit log | No `insert`/`update`/`delete` grant to browser roles; inserts only inside the owning RPC |
| Non-`active` membership treated as access | `status = 'active'` only, exercised for all four statuses |
| Unknown or `NULL` role ranking as a privilege | `role_rank` returns `NULL`, so `is_member` is false (decision 3) |
| Matrix test being vacuous | Seeded negative fixture proving the CI assertion fails |
| Function count drift | Existing config validator keeps the seven-function assertion; no function added |

## 8. Open items after the decisions

### 8.1 **Conflict — decision 1 versus `AGENTS.md` §4 and ADR 0003 Decision 2** (blocks P2.4 and P2.5)

Decision 1 requires `public.create_organisation()` to create the organisation **and** the owner membership atomically, with identity from `auth.uid()`. Two accepted sources stand in the way:

1. `AGENTS.md` §4: "Every `SECURITY DEFINER` function must verify tenant membership itself, because it bypasses RLS." At creation time **no tenant and no membership exist**, so the required check is vacuous for this path and the rule cannot be satisfied literally.
2. ADR 0003 Decision 2 (Accepted): "No Auth database trigger and no `SECURITY DEFINER` provisioning function may be introduced", justified by that same `AGENTS.md` rule.

Why the function cannot simply be `SECURITY INVOKER`: `organisation_members` is `SELECT`-only for the browser (§7.5), so an invoker RPC could not insert the owner membership row. Adding an INSERT policy for the creator's own `owner` row would let any authenticated user self-insert an owner membership into any `org_id` they can name — worse than the exception it avoids. The service-role path belongs to `org-membership`, which decision 8 defers.

**Therefore the task stops.** The only consistent option needs an explicit owner decision: a narrowly scoped, written exception permitting exactly one `SECURITY DEFINER` creation function, with compensating controls — actor from `(select auth.uid())` only; no `org_id`, role, status or `created_by` accepted from the caller; the newly created organisation returned; `search_path = ''`; `execute` revoked from `public` and `anon`; `authenticated` only; no update or delete of any existing row; pgTAP non-member and `anon` denial; plus an ADR 0003 amendment stating that its Decision 2 prohibition covers profile provisioning and not this creation path. Decision 1 itself asks for exactly this verification before implementation, so no source is being overridden silently.

### 8.2 Implementation details that are not owner decisions

| Item | Handling |
|---|---|
| `audit_logs.ip` / `user_agent` | `NULL` in Phase 2 — PostgREST RPCs expose no request headers. Stated as a limitation; not fabricated |
| `audit_logs` retention | None in Phase 2; the §7.6 12-month sweep is Phase 10, with the audit viewer in Phase 8 |
| `profiles` self-only (decision 10) | Member lists can show `user_id` and role but no display name or avatar. Accepted limitation until a separately reviewed decision |
| `created_at`/timestamps on tenancy tables | Not in §7.4's column list; added as ordinary implementation detail, records only |
| `organisation_members` FK behaviour on `auth.users` deletion | Must not cascade-delete audit history; `ON DELETE RESTRICT`/`SET NULL` is a P2.2 choice constrained by "append-only audit" |
| Function-directory count check (§2.1) | Still unimplemented; pre-existing gap, out of Phase 2 scope, unaffected by decision 8 |

## 9. Non-goals for Phase 2

Projects, repositories, GitHub installations, scans, findings, policies, AI, audit **UI**, invitations and email, `org-membership`, Realtime, co-member profile reads, member limits, and any new Edge Function.

## 10. Confirmation

This document is planning only. Nothing in the application, database, tests, configuration or dependencies was created or modified while producing it; no destructive database or Docker command was run, and P2.1 was not started.
