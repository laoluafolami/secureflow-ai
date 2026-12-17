# Phase 2 tenancy plan — review report

- **Date:** 2026-12-10
- **Task:** read-only verification of the approved Phase 2 tenancy requirements and production of an implementation plan
- **Result:** requirements extracted and verified against Revision 3.2 and `AGENTS.md`; eight-task sequence proposed; eleven decisions flagged for owner approval. No implementation change was made.
- **Stopped after this task.** P2.1 was not started.

## 1. Files inspected

| File | Purpose |
|---|---|
| `docs/archive/architecture-review-v3.2.md` | §2.1–§2.2 function inventory, §5.2 key model, §6 frontend/tenant cache, §7.3 `app` schema and `app.is_member()`, §7.4 entity definitions, §7.5 access paths and write posture, §7.7 RLS controls, §8 service-role containment, §15 test matrix, §18 Phase 2 |
| `AGENTS.md` | §4 security architecture (RLS, `SECURITY DEFINER`, `USING (true)`, anon privileges, service-role allowlist, audit logging), §6 module list, §7 database direction, §8 working rules, §9 cost, §10 immediate instruction |
| `docs/adr/0003-authentication-and-profile-provisioning.md` | Accepted Decisions 1–3, deferred 4–5, and the profile-visibility constraint for Phase 2 |
| `docs/archive/phase-1-plan.md` | Phase 1 scope and the Phase 2 boundaries it deferred |
| `docs/archive/phase-1-t10-report.md`, `docs/reports/phase-2-p2.0-report.md`, `docs/reports/phase-2-p2.0-acceptance-report.md` | Phase 1 completion evidence and the ADR acceptance state |
| `supabase/migrations/*.sql` (2 files) | Confirms only `public.health()` and `public.profiles` exist; no `app` schema, no tenancy tables |
| `supabase/config.toml` | Seven functions, `org-membership` with `verify_jwt = true`, `app` absent from `api.schemas` |
| `supabase/tests/rls/*.sql` (2 files) | Existing pgTAP coverage: profiles matrix and `anon` privilege guard |
| `tests/auth-negative.integration.test.mjs` | T9 live negatives that must stay green |
| `.github/workflows/ci.yml` | `database` job order; absence of an RLS/policy/view assertion |
| `scripts/lib/supabase-config.mjs` | The seven-function assertion that Phase 2 must not disturb |
| `frontend/src/features/dashboard/pages/SettingsPage.tsx` | Existing disabled organisation placeholder (the only UI hint) |

## 2. Requirements verified

All ten requested areas are covered in the plan with section citations:

1. **Organisation creation and ownership** — §7.4 entity, §2.2 (`public.create_organisation()` RPC), §7.5 write posture, §18 Phase 2. Ownership itself is only implied by `role = owner`; the rules are unresolved (plan §7.4).
2. **`organisation_members` structure** — §7.4 PK `(org_id, user_id)`, `role`, `status`; §7.3 requires `status = 'active'`. FKs, defaults and the status vocabulary are unresolved.
3. **Five roles** — §7.4 gives the exact set; §7.5 attaches minimum roles to actions.
4. **`app.is_member()` / `app.role_rank()`** — §7.3 supplies the full `is_member` body and privilege revokes; `role_rank` is referenced but never defined (unresolved mapping).
5. **Organisation-level RLS** — §7.5 read/write posture, §7.7 controls, §7.3 requirement that policies use `app.is_member` only, §18 acceptance for CI assertions.
6. **Personal organisation** — §18 states the outcome ("personal org on signup") but no mechanism; flagged as decision 1.
7. **Organisation switching** — §6 tenant-scoped query keys and mandatory cache clearing; storage/default behaviour unspecified (decision 7).
8. **Cross-tenant tests** — §15 matrix definition and release-blocker status, §7.7 item 6, §18 Phase 2 acceptance.
9. **Edge Functions** — §2.1/§8: only `org-membership` is implicated, for invitations; no function is needed for creation or role changes; no eighth function.
10. **Restrictions** — §7.7, `AGENTS.md` §4/§5/§9, plus the existing CI job order that must be preserved.

## 3. Ambiguities and conflicts

### 3.1 Genuine gaps in the sources (must be decided, not guessed)

| # | Gap | Consequence if guessed |
|---|---|---|
| 1 | Personal-organisation mechanism | Wrong choice creates an unauditable provisioning path or a `SECURITY DEFINER` trigger with no tenant |
| 2 | `organisation_members.status` vocabulary | Invited/removed members could be treated as active, or locked out entirely |
| 3 | `app.role_rank()` mapping and unknown-role behaviour | An off-by-one grants a lower role a higher privilege |
| 4 | Ownership rules (single owner, transfer, last-owner protection) | An organisation can be left ownerless or hijacked |
| 5 | Slug format/generation | Enumeration or an unusable signup flow |
| 6 | `deleted_at` semantics | Deleted tenants remain readable, or members lose data unexpectedly |
| 7 | Switching storage/default | Dashboard shows the wrong tenant after reload — the stale-cache class §6 calls a leak-shaped bug |
| 8 | Whether invitations are Phase 2 | Scoping `org-membership` early pulls hosted email into a phase that has deferred it (ADR 0003 Decision 4) |
| 9 | Whether `audit_logs` lands in Phase 2 | Administrative changes go unrecorded, contrary to `AGENTS.md` §4 |
| 10 | Widening `profiles` reads to co-members | Directly contradicts the accepted ADR 0003 constraint if done implicitly |
| 11 | Member limits | Not mentioned; no need to invent one |

### 3.2 Implementation gaps that are not ambiguities

- **No CI assertion for RLS/policies/views.** §7.7 item 2 requires one and §18 Phase 2 acceptance repeats it; the repository has only the T8 `anon` privilege guard. The plan schedules it as P2.8 with a negative fixture so it cannot be vacuous.
- **No cross-tenant matrix yet.** Expected — it is Phase 2 work and a release blocker.

### 3.3 Apparent conflicts, resolved

| Apparent conflict | Resolution |
|---|---|
| Architecture §6 names React 18; the app uses React 19 | Already settled by ADR 0002; unrelated to Phase 2 |
| `AGENTS.md` §6 module numbering suggests audit logs (module 13) comes later, while §4 requires recording administrative activity now | Not a conflict: module list is feature scope, Phase 0–10 is build order (`AGENTS.md` §6). Plan proposes a minimal append-only `audit_logs` in Phase 2 as decision 9 |
| §18 Phase 2 scope does not mention invitations, but `org-membership` exists in the function inventory | The function is configured, not implemented; plan defers invites unless approved (decision 8) |
| `AGENTS.md` §4 lists the redaction fuzz and ingest CPU tests as release blockers alongside the matrix | Those are ingest-phase obligations; only the RLS/RPC matrix is a Phase 2 blocker. No Phase 2 task claims them |
| `profiles` self-only visibility versus Phase 2 co-member needs | ADR 0003 explicitly forbids widening without the approved membership model and tested policies; plan makes it a separately approved item (decision 10) |

## 4. Files created

| File | Purpose |
|---|---|
| `docs/reports/phase-2-tenancy-implementation-plan.md` | Requirement register, eight-task sequence with acceptance criteria/tests/dependencies/risks, cross-cutting test plan, unresolved decisions |
| `docs/reports/phase-2-tenancy-plan-review-report.md` | This report |

No other file was created, modified or deleted.

## 5. Verification performed

| Check | Result |
|---|---|
| Migration inventory | Two Phase 1 migrations only; no `app` schema, no tenancy tables |
| Function inventory | Seven configured, `org-membership` `verify_jwt = true`, none implemented |
| CI database job | Starts stack, applies migrations, runs pgTAP then auth negatives; **no** RLS/policy/view assertion — recorded as P2.8 |
| Existing pgTAP | 15 assertions (profiles + `anon`); no tenancy coverage to duplicate |
| Existing frontend | No organisation context; `SettingsPage` has a disabled placeholder |
| ADR 0003 status | Accepted Decisions 1–3 with 4–5 deferred; its constraints are reflected in decisions 8–10 |
| Source citations | Every stated requirement traces to a named section; every gap is labelled unresolved |

No command that changes state was run. `supabase test db` and `npm run test:auth` were not needed for a read-only planning review and were left for P2.1's first verification.

## 6. Confirmations

- **No application code, migrations, RLS policies, tests, configuration or dependencies were changed.** Only two Markdown files were written.
- **Architecture Revision 3.2 untouched.** No requirement was invented; where the sources are silent the plan says so and asks for a decision.
- **No tenancy functionality implemented; P2.1 not started.**
- No destructive database or Docker command was run; no hosted service, remote, commit or push was involved.

Awaiting approval of the plan and, in particular, decisions 1–10 in its §7 before P2.1 begins.
