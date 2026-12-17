# Phase 2 — P2.0 acceptance report (ADR 0003)

- **Date:** 2026-12-10
- **Scope:** documentation only — record the project owner's decisions on ADR 0003
- **Outcome:** Decisions 1–3 marked **Accepted**; Decisions 4–5 marked **Deferred** with named resolution points. Original reasoning and decision history preserved.
- **Stopped after this task.** P2.1 was not started.

## 1. Files changed

| File | Change |
|---|---|
| `docs/adr/0003-authentication-and-profile-provisioning.md` | Status moved from Proposed to **Accepted** (Decisions 1–3); per-decision status lines updated; new **Decision history** section; new **Deferred decisions** section for 4–5; **Decision status** table replacing the old "Approval checklist"; consequences updated to point at the deferred items |
| `docs/adr/README.md` | ADR 0003 row status changed from `Proposed` to `Accepted (Decisions 4–5 deferred)` |
| `docs/reports/phase-2-p2.0-acceptance-report.md` | **Created** — this report |

No other file was touched. The ADR's Context, the three decision bodies, the security-boundaries table, the consequences reasoning and the alternatives table are unchanged apart from the status lines and the deferred cross-references.

## 2. Decisions accepted (2026-12-10)

| # | Decision | Text recorded in the ADR |
|---|---|---|
| 1 | Authentication method | Email and password using Supabase Auth for the initial release. OAuth and other authentication methods are outside the current scope and may be considered later. |
| 2 | Profile provisioning | Client-side, idempotent provisioning through the existing `ensureProfile()` flow. No Auth database trigger and no `SECURITY DEFINER` provisioning function. |
| 3 | Profile visibility | Self-only profile access during Phase 1. Organisation-based visibility only through the approved organisation membership model and tested RLS policies. |

The ADR also records that widening profile reads to co-members (row 3a in the decision-status table) is **not authorised** by this acceptance and requires the Phase 2 membership model, `app.is_member()`, the cross-tenant pgTAP matrix and a tested policy.

## 3. Decisions deferred

| # | Decision | Status | Must be resolved |
|---|---|---|---|
| 4 | Hosted email confirmation | **Deferred** — local development and automated tests keep `enable_confirmations = false` and localhost redirect URLs | **Before external users are onboarded to hosted production:** enable confirmation and verify email delivery plus redirect configuration end to end |
| 5 | Server-side password policy | **Deferred** — the 8–72 character rule exists only in the Zod client schema; the server applies Supabase's default | **Before production deployment:** configure Supabase Auth's server-side password policy consistently with the application's validation, as a separate tested change |

Neither deferred item was implemented, and no configuration or password rule was altered in this task.

## 4. Verification performed and results

| Check | Result |
|---|---|
| Header status line | `Accepted — 2026-12-10, for Decisions 1–3. Decisions 4–5 are Deferred` — present, consistent |
| Per-decision status lines | Decisions 1, 2, 3 each read **Accepted**; Decisions 4, 5 each read **Deferred** |
| `grep` for stale wording | No remaining "Approval pending", "Requires approval" or "Needs approval" text; "Proposed" appears only in the historical timeline entry |
| Final status table | Six rows: 1–3 Accepted, 3a not authorised, 4–5 Deferred with resolution points matching §3 above |
| Section order | Context → Decision history → Decisions 1–3 → Security boundaries → Consequences → Deferred decisions → Alternatives → Decision status. Headings intact; no duplicated or orphaned content |
| README consistency | ADR 0003 row reads `Accepted (Decisions 4–5 deferred)`; link target `0003-authentication-and-profile-provisioning.md` exists; 0001/0002 rows unchanged |
| Decision history preserved | Original proposal reasoning retained verbatim; the new timeline records Proposed → Accepted and the deferral |

No build, database or test command was required or run, because no executable artefact changed. The previously recorded evidence cited in the ADR (pgTAP 12 + 3 assertions, T9 4/4, mocked provider/query/guard suites) was left as the supporting record and was not re-run for a documentation edit.

## 5. Confirmations

- **No application code, migrations, RLS policies, Supabase configuration, dependencies or tests were changed.** Only Markdown files were written.
- **Architecture Revision 3.2 untouched.**
- **Original reasoning and decision history preserved**; unrelated decisions were not rewritten.
- **No P2.1 or tenancy implementation started.**
- No `supabase db reset`, `supabase stop` or Docker cleanup was run; no Git remote, commit or push was created.

ADR 0003 is now Accepted for Decisions 1–3, with 4–5 deferred. Phase 2 implementation remains blocked until the tenancy plan is approved separately.
