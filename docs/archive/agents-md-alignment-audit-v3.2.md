# SecureFlow AI — `AGENTS.md` Alignment Audit against Revision 3.2

> **Status: read-only review. No changes applied.**
>
> **Baseline:** `docs/archive/architecture-review-v3.2.md` (1,700 lines).
> **Subject:** `AGENTS.md` (220 lines, UTF-8 with BOM, CRLF).
> **Date:** 2026-12-08.
>
> This audit compares Freebuff's project instructions against the approved architecture baseline so that
> the two agree before implementation begins. Nothing in `AGENTS.md` or the archive was modified.

---

## 1. Files inspected

| File | Lines | Encoding | Read |
|---|---|---|---|
| `AGENTS.md` | 220 | UTF-8 **with BOM**, CRLF | complete |
| `docs/archive/architecture-review-v3.2.md` | 1,700 | UTF-8, LF | complete |

Git root verified as `C:/Users/laolu/Documents/2026Projects/secureflow-ai`.
The parent repository at `C:\Users\laolu` was not accessed.

## 2. Read-only confirmation

Only `git rev-parse`, `ls -la` and file reads were executed. No file was edited, moved or deleted.
No packages installed, no service connection, no migration, no git staging or commit, no phase
started, no new architecture revision written. The only file created is this report.

## 3. Alignment findings

| # | Area | Status | Finding |
|---|---|---|---|
| 1 | Stack & hosting | **Aligned** | §3 matches doc §3/§5/§19: Netlify static SPA, Edge Functions (TS/Deno) backend, Postgres functions/RPCs, no second runtime, Netlify Functions forbidden, pgmq + pg_cron/pg_net. |
| 2 | Function names | **Aligned (names)** | All seven appear: `ingest-token`, `ingest-scan`, `github-webhook`, `queue-worker`, `ai-assist`, `org-membership`, `admin-maintenance`. |
| 2a | "Exactly seven" rule | **Missing (omission)** | Doc §2.1 fixes the count, requires written justification for an eighth, defaults new behaviour to PostgREST/RPC, and CI-counts `supabase/functions/*/index.ts`. Absent from `AGENTS.md`. |
| 2b | `verify_jwt` + in-function guard | **Missing — highest risk** | Doc §2.1 disables platform JWT verification on five functions and makes `_shared/auth.ts` a *mandatory first statement*. `AGENTS.md` never mentions `verify_jwt` or the guard. An implementer following `AGENTS.md` alone could ship five unauthenticated endpoints. |
| 3 | Service-role allowlist | **Aligned** | §4 states "exactly five" with the identical names in the doc's order, and forbids `ingest-token`/`ai-assist`. Matches doc §8 and §20.6. |
| 3a | CI enforcement of allowlist | **Missing (minor)** | Doc §7.2/§8 enforce the `supabaseAdmin.ts` import allowlist by CI grep and `dist/` scan. `AGENTS.md` never says "CI grep". |
| 4 | RLS as primary control | **Aligned** | §4: RLS primary, enable in the creating migration and test, never frontend-only, isolation enforced. |
| 4a | RLS mechanics | **Missing (omission)** | Doc §7.7 calls all of these non-negotiable: `USING (true)` banned (with a public-table allowlist), view `security_invoker = on`, CI assertion over `pg_class`/`pg_policies`/`pg_views`, pgTAP matrix as release blocker. `AGENTS.md` says "implement and test RLS" without the specifics that actually catch leaks. |
| 4b | `SECURITY DEFINER` | **Aligned, partial** | §4 requires self-verification of membership — correct. Missing: `set search_path = ''` pinning and `revoke execute from public, anon`, both of which the doc applies to *every* such function. |
| 5 | Scan location & transmission | **Aligned** | §4 matches doc §1: scanners in the customer's runner, no whole-repo upload, minimum structured results, redact before transmit, least privilege. |
| 5a | Local policy gate | **Missing (medium)** | Doc §11 evaluates the policy **in the action** with exit `0/1/2` and advisory-never-blocks, so the gate survives a platform outage. `AGENTS.md` §5 only promises survival of an *AI* outage. |
| 6 | `queue_dispatch` columns | **Aligned** | §7 lists exactly the seven canonical columns, in the doc's order, with the same five `dispatch_status` values. No `requested_at`, no `last_invoked_at`. |
| 6a | `pending` before POST | **Aligned** | Explicit, and correctly described as the in-flight gate cleared only by reconciliation. |
| 7 | Cron entry point | **Ambiguous (latent conflict)** | §7 says dispatch "runs from pg_cron, through one wrapper (`app.dispatch_worker()`)". Doc §12.1.1 makes cron call **`app.tick_queue()`**, which reconciles first and only then calls `dispatch_worker()`. Read literally, `AGENTS.md` describes a cron that skips reconciliation and all four gates. `tick_queue` is named nowhere in `AGENTS.md`. |
| 7a | The four gates | **Imputed, not stated** | Demand / in-flight / backoff / lease are the doc's §12.1 table. `AGENTS.md` states only two of them by name. `halted` appears in the enum but its trigger (4xx, or 8 consecutive failures) and `app.reset_dispatch()` are absent. |
| 8 | Timing vocabulary | **Aligned** | `last_attempt_at` is the only attempt timestamp; VT 180 s; wall budget 90 s; 150 s Free hard limit; "split, never extend". All match doc §12.2 and §20.5. |
| 8a | Worker budget detail | **Missing (medium)** | Doc §12.2: 120 s lease refreshed at 45 s, read ≤ 10 messages, stop reading at 75 s, exit by 90 s, **`202` then `EdgeRuntime.waitUntil()`** with a guarded synchronous fallback, 5-attempt archive. Only the 90 s/180 s pair is present. The ack-before-process behaviour is decision 14 — an implementer cannot infer it. |
| 9 | Idempotency | **Aligned, thin** | `app.task_claims` named once. Missing: its key shape, 5-minute stale-claim rule, 7-day prune, and the `read_ct` cap of 5. Acceptable at doc level. |
| 10 | Backoff & failure handling | **Aligned, partial** | "Exponential backoff, never lose queued work" yes. Missing: 30 s doubling to a 10-minute cap, 4xx → `halted`, 8 failures → `halted`, `audit_logs 'dispatch.failed'`, `app.reset_dispatch()`. |
| 11 | `pg_net` tracking | **Aligned** | `last_request_id` in the column list, `net._http_response` reconciliation, beta-status warning, single wrapper, CI assertion. |
| 11a | Reconciliation detail | **Missing (minor)** | 20 s grace window (shorter than the 30 s tick) and the 2xx/4xx/5xx/no-response classification. The `queue-backstop.yml` fallback is deliberately absent — correct, since it is decision 6a, still open. |
| 12 | Health check security | **Aligned, strong** | §9 covers: publishable `sb_publishable_` in `apikey` only, never Bearer, never the secret key, read-only, no dummy records, no service-role, timestamp/ref/result, retries, `workflow_dispatch`, `gh workflow list --all`, 60-day caveat, `anon` holds no table privileges, "mitigates, does not guarantee". |
| 12a | Health check specifics | **Missing (minor)** | Workflow path `.github/workflows/db-health.yml`; secret names `SUPABASE_URL` / `SUPABASE_PUBLISHABLE_KEY`; `public.health()` is `security invoker`, `revoke all from public`, returns only `{ok, db_time, schema_version}`; the `anon`-privilege rule is a CI assertion, not just a convention. |
| 13 | Phases & dependencies | **Divergent, not conflicting** | §6 keeps the 14-module product list; the doc §18 has Phase 0–10 with acceptance criteria, including "Phase 0 first" and "queue work (Phase 10) after ingest (Phase 5)". Nothing contradicts, but neither document says which governs sequencing. |
| 14 | Batch cap 250 | **Missing (medium)** | `AGENTS.md` says "batch scan-result ingestion" with no number. Doc §4 and decision 1 fix **250 findings per HTTP request, total across scanners**. |
| 14a | Completeness / auto-close | **Missing (medium)** | Doc §4.2 + §10.4 + risk 2: a scan is `complete` only if every expected batch arrived *and* counts reconcile; auto-close requires `complete`. This guards the "dropped batch reads as fixed" failure — worth one line. |
| 14b | Server-side secret guard | **Missing (minor)** | §4 requires redaction before transmit (client side). Doc §10.5 requires an **independent** server-side guard rejecting `422` + audit, because the runner is not under our control. |
| 14c | Storage retention | **Missing (minor)** | Doc §7.6: no lifecycle rules exist; 30-day sweep via `storage.remove()` against `scan_artifacts`, re-runnable. `AGENTS.md` is silent on retention. |
| 14d | AI context allowlist | **Aligned, partial** | §5 has human review and outage independence. Doc §14 adds "no source code to the LLM" and no org/repo/author identifiers — a security rule, not a detail. |
| 15 | Preview deploys | **Missing (low)** | Risk 17: preview deploys must point at non-production Supabase. `AGENTS.md` has no analogue. |
| 16 | §10 Immediate Instruction | **Not yet stale** | Still correct while approval is pending. Should be revisited once 3.2 is approved, since it forbids the very Phase 0 the doc proposes. |

**No outright contradictions were found.** No text in `AGENTS.md` says something the architecture denies,
and no removal is required. The single *latent conflict* is finding 7 (cron → `dispatch_worker` versus
cron → `tick_queue`), which is an omission in a sentence that reads as a complete description of the path.
Everything else is a requirement that is simply not repeated.

## 4. Exact proposed changes to `AGENTS.md`

Ordered by risk, not by file position. Nothing here has been applied.

### A — Fix the dispatch path (finding 7)

Genuine ambiguity; apply regardless of the others.

```diff
 Background processing:
 - Supabase Queues (pgmq)
-- Supabase Cron (pg_cron) with pg_net for dispatch
+- Supabase Cron (pg_cron) with pg_net for dispatch — one entry point, `app.tick_queue()`, every 30 s
 - Short-running Edge Functions as queue consumers
```

```diff
-Queue dispatch runs from pg_cron, through one wrapper (`app.dispatch_worker()`), via pg_net, and must be failure-safe:
+Queue dispatch runs from pg_cron, through one entry point (`app.tick_queue()`), which reconciles the previous dispatch and then calls the single `pg_net` wrapper (`app.dispatch_worker()`), and must be failure-safe:
```

### B — Add the in-function auth guard (finding 2b)

Highest-risk omission: without it, five functions with `verify_jwt = false` have no stated authenticator.

```diff
 - Never expose the Supabase service-role key to the frontend. It may be used by exactly five Edge Functions: `ingest-scan`, `github-webhook`, `queue-worker`, `admin-maintenance`, `org-membership`.
+- Exactly seven Edge Functions exist: `ingest-token`, `ingest-scan`, `github-webhook`, `queue-worker`, `ai-assist`, `org-membership`, `admin-maintenance`. Adding an eighth requires written justification, and CI asserts the count.
+- Platform JWT verification is disabled for `ingest-token`, `ingest-scan`, `github-webhook`, `queue-worker` and `admin-maintenance`; each must reject unauthenticated calls itself, as its first statement, through the shared `_shared/auth.ts` guard. `ai-assist` and `org-membership` keep `verify_jwt = true`.
```

### C — Complete the worker and gate rules (findings 6, 7a, 8a, 10)

```diff
-- The worker writes exactly one column of `queue_dispatch`: `worker_lease_until`. It never sets `dispatch_status`, `last_attempt_at` or `next_attempt_at`. Duplicate processing is prevented by the visibility timeout plus `app.task_claims`, not by the lease.
+- The worker writes exactly one column of `queue_dispatch`: `worker_lease_until` (set to now + 120 s, refreshed at 45 s). It never sets `dispatch_status`, `last_attempt_at`, `next_attempt_at` or `last_request_id`. Duplicate processing is prevented by the visibility timeout plus `app.task_claims`, not by the lease.
+- All four gates must be open before a dispatch: demand (`pgmq.metrics()` depth > 0), in-flight (`dispatch_status <> 'pending'`), backoff (`next_attempt_at <= now()`) and lease (`worker_lease_until` null or expired). Reconciliation runs first on every tick with a 20 s grace window, shorter than the 30 s tick.
+- A 4xx from the worker, or eight consecutive dispatch failures, moves the row to `halted` with an audit entry; only an operator running `app.reset_dispatch()` clears it. Retrying a bad dispatch token cannot help.
+- The worker acknowledges `202` and then processes under `EdgeRuntime.waitUntil()`, with a guarded synchronous fallback when it is unavailable. It reads at most 10 messages, stops reading at 75 s and exits by 90 s. After five attempts (`read_ct`) a message is archived with its error, never deleted.
```

### D — Add the RLS mechanics (findings 4a, 4b)

```diff
 - Every SECURITY DEFINER function must verify tenant membership itself, because it bypasses RLS.
+- Every SECURITY DEFINER function also pins `set search_path = ''` and has `execute` revoked from `public` and `anon`.
+- `USING (true)` is banned outside an enumerated allowlist of public reference tables, and every view sets `security_invoker = on`.
+- CI asserts that every `public` table has RLS enabled and at least one policy, every view is invoker-safe, and `anon` holds no table privileges.
+- The cross-tenant pgTAP matrix, the redaction fuzz test and the ingest CPU test are release blockers.
```

### E — Add the ingest contract (findings 14, 14a, 14b)

```diff
-- Batch scan-result ingestion; never assume a single request can carry a whole scan.
+- Batch scan-result ingestion: the hard cap is 250 findings per HTTP request in total across all scanners, and no request is ever assumed to carry a whole scan.
+- A scan or scanner is `complete` only when every expected batch arrived and the declared finding counts reconcile; auto-close of findings requires `complete`, so a dropped batch can never read as "fixed".
+- The server re-runs redaction and the secret guard independently of the action, and rejects a batch with `422` plus an audit entry rather than trusting the runner.
```

### F — Local gate and AI context (findings 5a, 14d)

```diff
+The policy gate is evaluated locally in the customer's workflow — exit `0` pass, `1` policy failure, `2` scanner error — so it survives a platform outage; advisory mode never blocks.
+
 Security scanning and policy enforcement must continue to work if the AI service is unavailable.
 
 AI-generated remediation must be reviewed and tested before being applied.
+
+No source code and no organisation, repository or author identifiers are sent to the AI provider; only rule metadata and a truncated message.
```

### G — Retention and preview isolation (findings 14c, 15)

```diff
 Sensitive tables and helper functions belong in a non-API-exposed `app` schema. Async work uses Supabase Queues (pgmq) rather than a hand-rolled jobs table.
+- Supabase Storage has no lifecycle rules. Retained raw envelopes are 30 days, removed by the daily `admin-maintenance` sweep against `scan_artifacts`, which is re-runnable; findings are kept indefinitely.
```

```diff
 - Do not introduce another paid hosting provider or a second backend runtime without explicit approval.
+- A Netlify preview deployment must never point at the production Supabase project.
```

### H — Sequencing pointer (finding 13)

```diff
 14. Testing and deployment.
+
+The build order and acceptance criteria are Phase 0–10 in `docs/archive/architecture-review-v3.2.md` §18. Phase 0 foundations land first, and queue work (Phase 10) follows ingestion (Phase 5) because its cost properties need measured data.
```

### I — Health-check specifics (finding 12a)

Optional; §9 is already the strongest-aligned section.

```diff
 An anonymous-callable health endpoint must not expose tenant data, and the `anon` role must hold no privileges on application tables.
+
+That endpoint is `public.health()`: `security invoker`, no table access, `revoke all from public`, returning only `{ok, db_time, schema_version}`. The workflow is `.github/workflows/db-health.yml` and reads repo secrets `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`; the `anon`-privilege rule is asserted in CI, not assumed.
```

**Removals: none.** No statement in `AGENTS.md` contradicts Revision 3.2.

## 5. What should stay in the architecture document only

Appending all of the above would make `AGENTS.md` a second copy of §12 and §13, which is how the two
drifted apart in the first place. These belong in the doc and should **not** be duplicated:

- The 13-row OIDC validation table (doc §9.3) — only the principle ("bind on numeric repository and
  owner IDs, never names") is worth a line in `AGENTS.md`.
- The full `app.tick_queue()` / `app.dispatch_worker()` / `app.reset_dispatch()` SQL and the
  state-machine and reconciliation-classification tables (§12.1.0–§12.1.2).
- The four daily assertion queries and the curl `rc`-versus-`code` shell block (§12.4, §13.4).
- Invocation arithmetic and cost tables (§12.4, §16).
- The 22-risk register (§17), roadmap acceptance criteria (§18), scanner severity-mapping table and
  adapter interface (§10.2, §10.6), frontend directory structure (§6), `pg_net` version assertions (§12.5).

Rule of thumb used: a rule belongs in `AGENTS.md` if violating it silently produces a security,
correctness or cost defect; a rule stays in the doc if violating it produces a bug you would see
during implementation.

## 6. Unresolved questions requiring decision

1. **Batch cap and completeness (E).** Should `AGENTS.md` carry the 250-finding cap and the
   "auto-close requires complete" rule, or are those contract details that stay in the doc?
   Recommendation: include both — a mis-sized batch breaches the unraisable 2 s CPU ceiling, and a
   dropped batch reading as "fixed" is the worst correctness failure in the design.
2. **`queue-backstop.yml` (decision 6a).** Still open, so it is not proposed. If adopted, `AGENTS.md` §7
   should gain one sentence so the fallback is not rediscovered later.
3. **§6 module list versus §18 phases.** Keep both (product scope versus build order, with pointer H),
   or collapse to one? Two lists is exactly the kind of duplication that produced this revision.
4. **Level of health-check detail (I).** Name `public.health()`, the secret names and the workflow path
   in `AGENTS.md`, or leave §9 at principle level?
5. **§10 Immediate Instruction.** Leave as-is until 3.2 is approved, then replace with the Phase 0 gate?
   Editing it now would pre-empt approval.

Recommendation: apply **A, B, C and D** at minimum — A removes a real ambiguity on the dispatch path,
and B closes an auth gap that no other line in `AGENTS.md` covers.

## 7. Audit limits

Both files were read in full and compared by content, not by filename or prior summary. The findings
are a documentation comparison only: no code, migration or workflow was executed to validate the
architecture's claims, and nothing was proven beyond what the two documents state.
