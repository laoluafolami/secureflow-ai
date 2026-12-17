# SecureFlow AI — Architecture Review (Revision 3.2)

> **Status: proposal, awaiting approval.** No application code, migrations, packages, Netlify or Supabase connections have been made.
>
> **Supersedes** `docs/archive/architecture-review-v2-supabase.md` (Rev 2) and `docs/archive/architecture-review-v1-fastapi.md` (Rev 1).
>
> **Confirmed stack (binding):** Netlify (frontend) · Supabase Edge Functions (backend) · Supabase PostgreSQL · Supabase Auth · RLS · Supabase Queues.

---

## 0. What Revision 3.2 changes

Revision 3.2 keeps the Revision 3.1 architecture unchanged — seven Edge Functions, the 250-finding cap, five service-role functions, RLS as a primary control, demand-gated dispatch — and repairs one component: **the queue**. No new service, no paid tier, no additional function.

| Your item | Resolved in | Summary |
|---|---|---|
| 1. Duplicate queue dispatches | §12.1, §12.1.1, §12.1.4 | An explicit **in-flight gate**: `dispatch_status = 'pending'` is set *before* the POST and is cleared only by reconciliation. The claim is a row-locked `UPDATE`, so overlapping ticks cannot both win it. A worker that dies before writing its lease is recovered by reconciliation, not by luck |
| 2. Queue terminology | §0.2, §7.4, §12, §16, §17 | One design, one vocabulary. `requested_at` and `last_invoked_at` are **deleted** — neither was ever a column. The worker writes exactly one column. Queue depth from `pgmq.metrics()` is the only demand signal |
| 3. Visibility-timeout expiry | §12.1.4, §12.2 | Worker wall budget **90 s**, visibility timeout **180 s**, so a message can never resurface while its consumer may still be alive. No heartbeat; a job that needs more is split, not extended |
| 4. Health-check curl handling | §13.4 | curl's process exit status is captured separately from `%{http_code}`; `|| echo "000"` is gone; transport and HTTP failures are reported distinctly; retries and the non-zero exit are preserved |
| 5. Final consistency review | §20.5 | Every queue name, column, timeout, lease and cost figure checked against the schema that actually exists |

### 0.1 Revision 3.2 corrections, in detail

1. **Dispatch could double-fire.** The old gate tested only backoff and the lease. Between the POST and the worker's first write both are unset, so the next 30-second tick fired a second worker. Fixed by a `pending` state written *before* the POST, and by making the claim a single row-locked `UPDATE` that concurrent ticks cannot both win.
2. **Three identifiers did not exist.** `requested_at` and `last_invoked_at` were invented in prose — §7.4 declared neither — and `last_attempt_at` was used inconsistently alongside them. The schema in §7.4 and §12.1.0 is now the single source of truth.
3. **Two statements contradicted each other about the dispatch flag.** Both are now literally true for the same reason: no producer writes to `queue_dispatch` at all.
4. **The visibility timeout was shorter than the worker's own lifetime.** 60 s VT against a permitted 150 s invocation meant `pgmq` could hand a message to a second worker while the first was still processing it. VT raised to 180 s and the wall budget cut to 90 s.
5. **The health check could not distinguish "no response" from "HTTP 000".** The curl exit status and the write-out were collapsed into one variable, and `|| echo "000"` could append a second `000`.

### 0.2 One queue design, one vocabulary

Every queue identifier in this document and in `AGENTS.md` now resolves to something that exists. Where the old wording is quoted, it is to record that it was removed.

| Old wording | Status | Canonical replacement |
|---|---|---|
| `queue_dispatch.requested_at` | **Deleted** — never a column | Demand is read from `pgmq.metrics('scan_tasks').queue_length`; no flag is stored |
| `queue_dispatch.last_invoked_at` | **Deleted** — never a column | `last_attempt_at` = when `app.dispatch_worker()` was last called |
| "Producers set no dispatch flag" | Kept, and now literally true | No producer touches `queue_dispatch` |
| "The ingestion RPC sets a dispatch flag" | **Wrong — removed** | `app.ingest_scan_batch()` calls `pgmq.send()` and nothing else |
| Worker "re-set `requested_at`" | **Removed** | The worker writes exactly one column: `worker_lease_until`. Remaining depth is the demand signal |
| Daily assertion on `last_invoked_at` | Corrected | Assertions on `dispatch_status`, `last_attempt_at` and depth (§12.4) |
| Visibility timeout 60 s | **Corrected** | 180 s, set on every `pgmq.read` (§12.2) |
| "Worker lease prevents duplicate workers" | Narrowed | The lease paces dispatch. Duplicate *processing* is prevented by `pgmq` VT + `app.task_claims` + idempotent handlers (§12.1.4) |

### 0.3 The five inconsistencies, and their resolution

| # | Defect in Rev 2 | Resolution |
|---|---|---|
| 1 | Policies called `app.is_member()`; the function was declared as `public.app_is_member()` | **One `app` schema**. Helper is `app.is_member(uuid, text)`, never exposed over the API (§7.3) |
| 2 | Service role was "importable only by 4 functions", but `assistant` needed it to read findings and write drafts | **`ai-assist` is excluded from the allowlist.** It runs entirely under the caller's JWT (§8) |
| 3 | Functions appeared as `invite` / `membership`, `worker`, `admin-maintenance` — 7 named inconsistently, sometimes 8 | **Exactly seven, kebab-case, fixed** (§2.1) |
| 4 | "250 findings per scanner" *and* "250 per request" both appeared | **250 findings per HTTP request in total**, across all scanners (§4) |
| 5 | "Supabase Storage 30-day lifecycle" — **no such feature exists** | Retention is a **ledger plus a scheduled `storage.remove()` sweep** (§7.6) |

### 0.4 Two errors of mine, corrected

- **Invocation arithmetic.** Rev 2 said a 30-second cron is "86,400 invocations/day → 2.6M/month". That figure is for a *one-second* interval. The correct value is 2,880/day ≈ 86,400/month. Combined with demand-gating (§12.1), **idle dispatch costs zero function invocations**, so the cost picture in Rev 2 was materially overstated. Revised model in §16.
- **Storage lifecycle.** Supabase Storage has no bucket expiry rules. Any design that assumes "objects delete themselves" is wrong. Replaced with an explicit sweep.

### 0.5 Revision 3.1 corrections (retained)

| # | Correction | Where |
|---|---|---|
| 1 | Health check uses the **publishable key** `sb_publishable_...` in the `apikey` header **only** — no `Authorization: Bearer`, which is invalid for a non-JWT key. `SUPABASE_ANON_KEY` renamed to `SUPABASE_PUBLISHABLE_KEY` throughout | §5.2, §13.2–§13.4 |
| 2 | Service-role allowlist stated as **five functions** everywhere, including `AGENTS.md`, with an identical name list | §8, `AGENTS.md` §4 |
| 3 | Queue dispatch made **failure-safe**: `pg_net` request ID tracked, dispatch outcomes reconciled, backoff-and-retry that cannot lose queued work, worker lease preventing duplicate workers, crash recovery | §12.1 |
| 4 | `pg_net` **beta status** and dependency documented: extension setup, compatibility assertions, and a working fallback if it changes or disappears | §12.5 |
| 5 | Scheduled health-check **maintenance**: how to verify the workflow is still enabled, re-enable it, and the 60-day inactivity caveat | §13.6 |
| 6 | Consistency sweep, no new infrastructure, no new paid services | §20.7 |

---

## 1. Trust zones and data flow

| Zone | Contents | Posture |
|---|---|---|
| **A. Customer environment** | Repo, runner, secrets, `GITHUB_TOKEN` | No customer secret may cross into B |
| **B. Public scan action** | `secureflow-ai/scan-action` (TS, SHA-pinned) | Supply-chain boundary; holds no long-lived platform credential |
| **C. Ingest edge** | `ingest-token`, `ingest-scan`, `github-webhook` | Internet-facing; untrusted input; hard 2 s CPU ceiling |
| **D. Control plane** | Seven Edge Functions + `SECURITY DEFINER` RPCs | Trusted; holds the service-role key |
| **E. Data plane** | Postgres + RLS; `app` schema not API-exposed | **Primary** authorisation layer for browser traffic |
| **F. AI provider** | External LLM API | Optional; out of the critical path |

```
Customer repo ──► GitHub Actions runner
                    │ 1. gitleaks/semgrep/trivy/checkov        (local; no source upload)
                    │ 2. normalise → canonical FindingRecord   (_shared types)
                    │ 3. redact + assert-no-secrets
                    │ 4. evaluate policy locally → exit 0/1/2
                    │ 5. upload SARIF to GitHub code scanning
                    └─ 6. OIDC exchange → POST ≤250 findings per request

Edge Function `ingest-scan`
    verify scoped JWT → binding checks → Zod → secret guard
    → RPC app.ingest_scan_batch()  [single transaction]
    → pgmq.send() inside the same transaction  → 202
    (dispatch is gated on queue depth — producers set no flag)

pg_cron (30 s)  ── app.tick_queue(): reconcile the last dispatch, then POST only when
                    depth > 0 AND status <> 'pending' AND backoff elapsed AND lease expired ──►
queue-worker  ──► 202 ack → claim task_key → process → delete (180 s VT) / retry / archive

pg_cron (daily) ──► admin-maintenance ──► storage.remove() sweep + retention SQL

Browser (Netlify SPA) ──► supabase-js ──┬─► PostgREST (RLS; auth.uid())
                                        ├─► public RPCs (SECURITY DEFINER, self-checking)
                                        └─► ai-assist (user JWT)

GitHub Actions (daily) ──► PostgREST rpc/health ──► Postgres   [read-only, publishable key]
```

Invariant preserved: **the platform is never in the scanning or gating path.**

---

## 2. Function inventory

### 2.1 Exactly seven functions

| # | Name | Trigger | Auth | Service role | CPU |
|---|---|---|---|---|---|
| 1 | `ingest-token` | Called by the action | GitHub OIDC JWT | No | Low |
| 2 | `ingest-scan` | Called by the action | Scoped 15-min JWT | **Yes** | **High** |
| 3 | `github-webhook` | GitHub | HMAC-SHA256 | **Yes** | Low |
| 4 | `queue-worker` | `pg_cron` via `pg_net` | Dispatch token | **Yes** | Medium |
| 5 | `ai-assist` | Browser | User JWT (platform-verified) | **No** | Low (I/O) |
| 6 | `org-membership` | Browser | User JWT | **Yes** | Low |
| 7 | `admin-maintenance` | `pg_cron` via `pg_net` | Dispatch token | **Yes** | Medium |

Naming rules: kebab-case, no abbreviations that change meaning, no generic `worker`/`api`. **Adding an eighth function requires written justification** — the default answer for new behaviour is a PostgREST resource or an RPC. A CI check counts `supabase/functions/*/index.ts` and fails above 7.

Per-function `verify_jwt` in `supabase/config.toml`:

| Function | `verify_jwt` | Why |
|---|---|---|
| `ingest-token`, `ingest-scan` | `false` | Callers hold a GitHub OIDC token or our own scoped HS256 token, neither of which the platform JWT verifier accepts. Both authenticate internally. |
| `github-webhook` | `false` | GitHub cannot present a Supabase JWT; HMAC is the authenticator |
| `queue-worker`, `admin-maintenance` | `false` | Cron cannot present a user JWT; a dedicated dispatch token is verified inside |
| `ai-assist`, `org-membership` | `true` | Genuine end-user sessions |

Disabling platform JWT verification means **the function must reject unauthenticated calls itself, as its first statement.** A shared `_shared/auth.ts` guard is mandatory in every one of the five.

### 2.2 What is deliberately not a function

| Concern | Where | Why |
|---|---|---|
| Finding reads, triage list, filters, pagination | PostgREST + RLS | natively supported; a function adds ~200–400 ms and burns an invocation |
| Finding **writes** (status changes) | `public.transition_finding()` RPC | Must write `finding_events` + audit atomically; must not be forgeable |
| Organisation creation / membership | `public.create_organisation()` RPC; Auth invite via `org-membership` | Invites need service role; the rest does not |
| Dashboard aggregates | Indexed SQL views (materialised views only if p95 demands) | 100k-row aggregation would breach CPU and 256 MB memory |
| CSV export | Client-side, paginated | Whole-org export risks the memory ceiling |
| Fingerprinting | `app.finding_fingerprint()` SQL | Pure CPU; Postgres does it in bulk |
| Bulk upsert | `app.ingest_scan_batch()` RPC | 250 round-trips from Deno is not viable |
| Rate limiting | `app.check_rate_limit()` RPC | Isolates share no memory |
| Retention / scheduling | `pg_cron` + `pg_net` | A function cannot schedule itself |
| **Manual admin health check** | **GitHub Actions `workflow_dispatch`** (§13.4) | Keeps `admin-maintenance` cron-only, removing the dual-auth conflict |

---

## 3. Edge Function limits and feasibility

Verified limits (Supabase docs, Nov 2026):

| Limit | Value | Plan-dependent |
|---|---|---|
| **CPU time per isolate** | **2 s** | **No** — identical on every plan |
| Wall clock | 150 s Free / 400 s Pro | Yes |
| Request idle timeout → 504 | 150 s | No |
| Memory | 256 MB | No |
| Bundle size | 20 MB (CLI) / 5 MB (server-side) | No |
| Functions per project | 100 Free / 1,000 Pro | Yes |
| Invocations included | 500,000 Free / 2 M Pro, then $2/M | Yes |
| Secrets | 100 per project, 48 KiB each | No |
| Nested function→function calls | 30 per trace / 60 s | No |
| Blocked outbound ports | 25, 587 | No |

**The CPU ceiling is the binding constraint and cannot be bought away.** A design needing 4 s of CPU is unshippable at any tier.

### 3.1 Feasibility verdict

| Capability | Verdict | Reasoning |
|---|---|---|
| Supabase JWT verification | ✅ | ~5–20 ms with cached JWKS |
| GitHub OIDC verification | ✅ | RS256 verify ~10–30 ms + one indexed lookup |
| HMAC webhook verification | ✅ | Few ms; constant-time compare |
| Zod validation, 250 findings | ⚠️ Care | Largest avoidable cost; benchmark, declutter if > 300 ms |
| Secret/entropy guard, 250 findings | ⚠️ Care | Allowlisted fields only, regex prefilter before entropy maths |
| Fingerprinting | ❌ Postgres | Per-finding pure CPU |
| Bulk upsert | ❌ Single RPC | Not 250 inserts from Deno |
| 1,000 findings in one request | ❌ Rejected | Breaches CPU and risks memory. Batched at 250 |
| Webhook → enqueue → 200 | ✅ | Target < 50 ms CPU; never process inline |
| Queue drain | ✅ | Read 5–10, process, delete; failures stay queued |
| AI completion (non-streaming) | ✅ | I/O-bound; impose 20–30 s timeout anyway |
| AI streaming | ⚠️ | Possible; still subject to the 150 s idle timeout |
| Rate limiting | ⚠️ Postgres | No shared state between isolates |
| Retention sweep | ❌ `pg_cron` + `admin-maintenance` | Deleting rows should never be a user-facing function |
| Aggregates | ❌ SQL views | Correct tool |
| PDF reports | ❌ Out of MVP | No native binaries, CPU-heavy, would need a paid third party |
| Resident worker / daemon | ❌ Impossible | Largest structural difference from a container platform |
| Raw TCP to Postgres | ❌ Not relied on | Use PostgREST/RPC |
| SMTP | ❌ Ports blocked | Use Supabase Auth mailer |
| Local scanner execution | ❌ Irrelevant | Scanners must run in the customer's runner (§4, `AGENTS.md`) |

### 3.2 Ingest CPU budget (target ≤ 600 ms, ceiling 2 s)

| Step | Budget |
|---|---|
| JWT verify (warm JWKS) | 10 ms |
| JSON parse (~150–300 KB) | 5–15 ms |
| Zod validation, 250 findings | 150–250 ms |
| Secret guard, 250 findings | 150–250 ms |
| RPC invocation overhead | 20 ms CPU |
| Audit + `pgmq.send()` | 10 ms |
| **Total** | **~350–550 ms** |

If a batch exceeds ~1.2 s in measurement the answer is a **smaller batch**, not a bigger limit. Batch size is server-advertised (`batch_size` in the ingest token) so tuning never requires an action release.

### 3.3 Error semantics the action must implement

| Status | Meaning | Action behaviour |
|---|---|---|
| `546` | CPU or memory limit hit | **Retry with backoff**; then degrade to `partial` |
| `504` | Idle timeout | Retry with backoff |
| `429` | Our rate limiter | Backoff |
| `422` | Validation or secret-guard rejection | **Do not retry**; fail the job with the field path |
| `409` | Same `external_id`, different content | Fail loudly — indicates non-determinism |

Conflating `546` with `422` would make the gate misreport scan integrity.

---

## 4. The batch contract (resolves inconsistency #4)

**A single hard cap of 250 findings per HTTP request, counted across all scanners.** Not per scanner. The reason is that CPU is spent per request, so a limit expressed per scanner would allow 4 scanners × 250 = 1,000 findings in one request and blow the budget.

### 4.1 Envelope

```
POST /functions/v1/ingest-scan
Authorization: Bearer <scoped 15-min JWT>

{
  "schema_version": 1,
  "scan": {
    "external_id": "...", "commit_sha": "<40 hex>", "ref": "refs/heads/main",
    "event": "push|pull_request|schedule|workflow_dispatch",
    "started_at": "...", "completed_at": "...",
    "action_version": "1.4.0", "runner_os": "Linux",
    "batches_expected": 4
  },
  "batch": { "index": 0, "count": 4, "finding_count": 250 },
  "scanners": [
    { "scanner_id": "semgrep", "status": "complete", "tool_version": "1.90.0",
      "config_hash": "sha256:...", "truncated": false,
      "declared_finding_count": 180 }
  ],
  "findings": [ /* 0..250 canonical records; each carries its own scanner_id */ ]
}
```

Key points:

- `scanners[]` carries **metadata only** and is repeated on every batch; the server upserts on `(scan_id, scanner_id)` so repetition is idempotent.
- `findings[]` is **flat**; each record already carries `scanner_id` (it is part of the fingerprint anyway). This is what makes a single global cap expressible.
- `declared_finding_count` per scanner and `batch.finding_count` give the server a **completeness check independent of the batch count**.
- A scanner with zero findings still appears in `scanners[]` with `declared_finding_count: 0`, so "ran and found nothing" is distinguishable from "did not run".
- `batches_expected` is computed after chunking: `max(1, ceil(total_findings / batch_size))`.

### 4.2 Completeness is a correctness requirement

After the final batch arrives the server asserts:

1. `count(distinct batch_index received) == batches_expected`
2. `sum(finding_count received) == sum(declared_finding_count across scanners)`

Both must hold before a scan or scanner is marked `complete`. Otherwise `partial`. Auto-close (§10.4) requires `complete`. **This is the new failure mode introduced by batching** — a dropped batch must never read as "fixed".

---

## 5. Deployment architecture

```
Netlify (free)                          Supabase (free → Pro when required)
┌──────────────────────────┐            ┌──────────────────────────────────────────┐
│ React + Vite SPA         │            │ Auth (GoTrue)        sessions, OAuth     │
│ static, CDN              │  supabase  │ PostgREST            RLS-enforced reads  │
│ SPA fallback + CSP       │ ─────────► │ Postgres             data, RPCs, RLS     │
└──────────────────────────┘  -js       │ Edge Functions ×7    privileged paths    │
                                        │ pgmq                 durable jobs        │
GitHub Actions (customer)               │ pg_cron + pg_net     dispatch, retention │
  scan-action ──OIDC──► ingest-scan ───►│ Storage              redacted envelopes   │
                                        │ product.health()     read-only liveness  │
GitHub Actions (platform, daily)        └──────────────────────────────────────────┘
  curl ──Publishable key──► /rest/v1/rpc/health
```

No container platform, no Redis, no broker, no second host, **no second backend runtime**. Netlify Functions are explicitly ruled out — they would reintroduce a runtime and an undisclosed cost path.

### 5.1 Netlify configuration (Phase 0)

`netlify.toml`:

```toml
[build]
  base    = "frontend"
  command = "npm run build"
  publish = "dist"

[build.environment]
  NODE_VERSION = "22"

# SPA fallback. Netlify serves real files first, so /assets/* is unaffected.
[[redirects]]
  from   = "/*"
  to     = "/index.html"
  status = 200

[[headers]]
  for = "/*"
  [headers.values]
    X-Frame-Options           = "DENY"
    X-Content-Type-Options    = "nosniff"
    Referrer-Policy           = "strict-origin-when-cross-origin"
    Permissions-Policy        = "camera=(), microphone=(), geolocation=()"
    Strict-Transport-Security = "max-age=31536000; includeSubDomains"
    Content-Security-Policy   = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self' https://PROJECT_REF.supabase.co wss://PROJECT_REF.supabase.co; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'"

[[headers]]
  for = "/assets/*"
  [headers.values]
    Cache-Control = "public, max-age=31536000, immutable"
```

`style-src 'unsafe-inline'` is required by Radix portal styles — style-only, the one concession. `connect-src` must list the Supabase origin or all requests are blocked; substitute `PROJECT_REF` in Phase 0.

### 5.2 Environment separation

| Surface | Variables | Secret? |
|---|---|---|
| Netlify build | `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` | **No** — publishable by design |
| Edge Functions | `SUPABASE_SERVICE_ROLE_KEY`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_WEBHOOK_SECRET`, `AI_API_KEY`, `INGEST_TOKEN_SECRET`, `DISPATCH_TOKEN` | Yes |
| GitHub repo secrets | `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` | No, but stored as secrets to avoid embedding |
| Vault | `project_url`, `dispatch_token` | Yes (read by `pg_cron`) |

Key forms in the current Supabase API-key model:

- **Publishable** — `sb_publishable_...`. Browser-safe. Maps to the `anon` database role. Used by the SPA and by the health-check workflow. It is **not a JWT**, so it must be sent as `apikey: ...` and must **never** be sent as `Authorization: Bearer`.
- **Secret** — `sb_secret_...`, held in the Edge Function secret `SUPABASE_SERVICE_ROLE_KEY`. Bypasses RLS. Never leaves the server.

CI asserts that the only `VITE_` variables present are the two publishable ones, and greps `dist/` for both `sb_secret_` and `service_role`.

---

## 6. Frontend (Netlify)

React 18, TypeScript, Vite, TanStack Query, React Router, Zod, Tailwind + Radix, react-hook-form.

```
frontend/src/
  app/            router.tsx providers.tsx queryClient.ts errorBoundary.tsx
  features/       auth/ organisations/ projects/ scans/ findings/ policies/
                  assistant/ audit/ dashboard/
  components/ui/  primitives
  lib/            supabaseClient.ts (publishable key only)  queries/  schemas/  formatters
  routes/
```

Because the browser talks to PostgREST directly, three rules:

- All Supabase calls live in `lib/queries/`, never inline in components — RLS assumptions stay auditable in one place.
- Query keys are tenant-scoped (`['org', orgId, 'findings', …]`); the cache **must** be cleared on sign-out and org switch. A stale tenant cache is a data-leak-shaped bug.
- Realtime is **deferred** (free-tier connection limits; 15 s polling is adequate).

---

## 7. Backend structure and data model

### 7.1 Layout

```
supabase/
  config.toml                 # per-function verify_jwt (§2.1)
  migrations/                 # SQL only: tables, RLS, RPCs, triggers, extensions
  functions/
    _shared/                  # ★ canonical shared code (see 7.2)
      auth.ts cors.ts validate.ts secretGuard.ts ratelimit.ts
      errors.ts log.ts supabaseAdmin.ts policy/{evaluator,types}.ts
      schema/{envelope,finding}.ts
    ingest-token/index.ts
    ingest-scan/index.ts
    github-webhook/index.ts
    queue-worker/index.ts
    ai-assist/index.ts
    org-membership/index.ts
    admin-maintenance/index.ts
  tests/
    rls/                      # pgTAP: tables × roles × tenants
    rpc/                      # pgTAP: RPC invariants
    fixtures/
action/                       # the published GitHub Action
conformance/                  # policy vectors, JSON
docs/
```

### 7.2 Where shared code lives (corrects a Rev 2 assumption)

Rev 2 placed shared code at repo-root `shared/` and assumed the Supabase CLI would bundle imports from outside the functions root. That is not something to rely on. **Canonical shared code lives at `supabase/functions/_shared/`**, which the CLI bundles by design. The action imports it by relative path (`../../supabase/functions/_shared/...`) and `ncc` resolves it normally for Node.

Constraints on `_shared/`: portable TypeScript only — no `node:`, no `Deno.` globals in the portable subset (`policy/`, `schema/`). Enforced by typechecking it under both `tsc` (Node lib) and `deno check`.

**Import discipline:**

- `_shared/supabaseAdmin.ts` may be imported only by `ingest-scan`, `github-webhook`, `queue-worker`, `org-membership`, `admin-maintenance` — five call sites, four of them cron/webhook/ingest paths. A CI grep enforces the allowlist and fails on `ai-assist`.
- `_shared/cors.ts` holds an origin allowlist (Netlify production domain + preview pattern). Never `*`.

### 7.3 Schema and the `app` schema (resolves inconsistency #1)

Schemas:

- **`public`** — API-exposed. Tables and the RPCs clients call.
- **`app`** — **not** in PostgREST's exposed schemas. Helpers, private tables, internal functions.
- **`pgmq`**, **`storage`** — platform-owned.

`app` carries two kinds of thing, and both benefit from being unexposed: private tables (`ingest_tokens`, `rate_limits`, `oidc_replay`, `assistant_cache`, `queue_dispatch`) and helper functions (`is_member`, `role_rank`, `finding_fingerprint`). Keeping helpers out of `public` also prevents a client from calling `is_member()` to probe arbitrary org membership.

```sql
-- app.is_member: the single definition used by every policy. No public duplicate.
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

Policies reference **`app.is_member(...)`** and nothing else. The `(select auth.uid())` wrapping lets Postgres evaluate it once per query as an InitPlan rather than per row — material on a 100k-row findings table.

### 7.4 Entities

`public`:

```
profiles(id → auth.users.id, display_name, avatar_url)
organisations(id, name, slug UNIQUE, is_personal, created_by, deleted_at)
organisation_members(org_id, user_id, role, status, PK(org_id,user_id))
    role ∈ owner|admin|security_manager|developer|viewer
github_installations(id, installation_id UNIQUE, account_login, account_id,
                     account_type, org_id, suspended_at, permissions jsonb)
projects(id, org_id, name, slug, UNIQUE(org_id,slug), archived_at)
repositories(id, project_id, github_repo_id UNIQUE, github_owner_id,
             full_name, default_branch, private, archived, installation_id)
scans(id, org_id, project_id, repository_id, external_id, commit_sha, ref, event,
      is_pr, status, batches_expected, batches_received, findings_expected,
      findings_received, started_at, completed_at, action_version,
      UNIQUE(project_id, external_id))
scan_scanners(id, org_id, scan_id, scanner_id, tool_version, config_hash,
              status, declared_count, received_count, truncated, error_code)
findings(id, org_id, project_id, fingerprint, scanner_id, rule_id, category,
         severity, raw_severity, confidence, cvss, title, package jsonb,
         status, first_seen_scan_id, last_seen_scan_id, resolved_at,
         UNIQUE(project_id, fingerprint))
finding_occurrences(id, org_id, finding_id, scan_id, commit_sha, path,
                    start_line, end_line, message,
                    UNIQUE(finding_id, scan_id, path, start_line))
finding_events(id, org_id, finding_id, actor_type, actor_id,
               from_status, to_status, reason, at)
security_policies(id, org_id, project_id, version, mode, config jsonb, updated_by, active)
policy_evaluations(id, org_id, scan_id, policy_version, verdict, blocking_count, detail jsonb)
remediation_tasks(id, org_id, finding_id, status, source, model, content, created_by)
audit_logs(id, org_id, actor_type, actor_id, action, target_type, target_id,
           ip, user_agent, metadata jsonb, created_at)      -- append-only
scan_artifacts(id, scan_id, org_id, storage_path, bytes, created_at, deleted_at)
```

`app`:

```
ingest_tokens(id, project_id, token_prefix, token_hash, revoked_at, last_used_at)
rate_limits(key, window_start, count)
oidc_replay(jti_hash, expires_at)          -- replay cache, TTL = token lifetime
assistant_cache(cache_key PK, content, model, created_at)
queue_dispatch(id=1, dispatch_status, last_attempt_at, last_request_id,
               consecutive_failures, next_attempt_at, worker_lease_until, last_error)
task_claims(task_key PK, worker_id, claimed_at, completed_at)  -- idempotency; pruned after 7 days
```

Design notes carried from earlier revisions, unchanged and still correct:

- **`findings` / `finding_occurrences` split** — a finding is a logical vulnerability with a lifecycle; occurrences are where a scan saw it. Without it, "is it fixed?" is unanswerable.
- **Per-scanner status** drives auto-close safety.
- **`repositories.github_repo_id` unique globally** — prevents two projects claiming one repo. `github_owner_id` is stored for OIDC binding (§9.3).
- **`audit_logs` append-only** — no UPDATE/DELETE grants to any application role.
- **Raw envelopes in Storage, indexed by `scan_artifacts`** (§7.6).

### 7.5 Access paths

| Path | Caller | Identity | RLS | Self-check required |
|---|---|---|---|---|
| PostgREST | Browser | User JWT → `auth.uid()` | **Enforced** | No |
| `public` RPC (`SECURITY DEFINER`) | Browser | User JWT | **Bypassed** | **Yes — always** |
| Edge Function + service role | 5 allowlisted functions | Service role | Bypassed | **Yes — tenant predicate in every query** |

The trap worth naming: a `SECURITY DEFINER` function **runs as its owner and ignores RLS**. Every such function must take `org_id` and verify membership itself. RLS will not catch a missed check there, so pgTAP tests each RPC as a non-member (§15).

Write posture:

| Table | Browser | Writes via |
|---|---|---|
| `scans`, `scan_scanners`, `finding_occurrences`, `policy_evaluations`, `scan_artifacts` | SELECT | `app.ingest_scan_batch()` (service role only) |
| `findings` | SELECT | `public.transition_finding()` (checks `developer`+, writes event + audit) |
| `organisations`, `projects`, `repositories` | SELECT + limited (`admin`+) | RPC |
| `organisation_members` | SELECT | `org-membership` function / RPC |
| `security_policies` | SELECT | `public.publish_policy()` (`security_manager`+) |
| `audit_logs` | SELECT (`admin`+) | inserts only from RPCs |
| `github_installations` | SELECT (`admin`+) | webhook function |
| all `app` tables | **none** | functions/RPCs |

### 7.6 Retention with a supported Storage mechanism (resolves inconsistency #5)

**Supabase Storage has no lifecycle or expiry rules** — unlike S3 there is no bucket policy that deletes objects after N days. Rev 2 assumed one existed; that was wrong.

Correct design — a ledger plus a scheduled sweep:

1. `ingest-scan` writes the compressed redacted envelope to bucket `scan-envelopes` at
   `{org_id}/{scan_id}/{batch_index}.json.gz`, then inserts a `scan_artifacts` row. The object write and the row insert are **not** atomic (two systems); the row is inserted *after* a successful upload, so a row never points at a missing object. An orphaned object is possible on crash and is covered by the orphan sweep below.
2. `admin-maintenance` runs daily via `pg_cron`:
   - `select id, storage_path from scan_artifacts where deleted_at is null and created_at < now() - interval '30 days' order by created_at limit 100`
   - `storage.from('scan-envelopes').remove(paths)` in batches of ≤100
   - `update scan_artifacts set deleted_at = now() where id = any(...)`
   - **`remove()` is idempotent for already-absent objects**, so a retried sweep is safe.
3. Orphan sweep (weekly): list `{org_id}/{scan_id}/` prefixes older than 30 days with no matching `scan_artifacts` row and remove them. This is the only way to catch objects whose ledger row was never written.
4. On `410`/absence, mark `deleted_at` anyway — do not loop forever.

Retention policy: raw envelopes 30 days; findings indefinite; `audit_logs` 12 months; AI prompts not stored.

Is storing envelopes necessary at MVP? It buys debuggability of ingest failures. If you prefer to minimise data, the alternative is to store nothing and rely on structured logs — flagged in §21.

### 7.7 RLS as a primary control

Because the browser reaches PostgREST directly, RLS is the only check on most read paths. Compensating requirements, all non-negotiable:

1. `enable row level security` in the **same migration** that creates the table.
2. **CI assertion** over `pg_class` + `pg_policies` + `pg_views`: every table in `public` has RLS enabled **and** ≥ 1 policy; every view has `security_invoker = on`. A single query; fails the build.
3. **`USING (true)` banned**, except an explicit allowlist of genuinely public reference tables which the same test enumerates.
4. Views are the sneaky leak — `security_invoker` is mandatory and CI-checked.
5. Sensitive tables in `app`, which PostgREST does not expose.
6. pgTAP cross-tenant matrix is a **release blocker**.

---

## 8. Service-role containment (resolves inconsistency #2)

The service-role key (`sb_secret_...`) bypasses RLS entirely. Its use is restricted to **exactly five functions**, and this list is identical here and in `AGENTS.md` §4:

| Function | Why service role is unavoidable |
|---|---|
| `ingest-scan` | Writes findings across the tenant boundary on behalf of a project, not a user |
| `github-webhook` | Maintains installations/repositories from events with no user session |
| `queue-worker` | Processes jobs for many orgs in one invocation |
| `admin-maintenance` | Retention sweep across all orgs |
| `org-membership` | Calls `auth.admin.inviteUserByEmail`, which requires service role |

**The allowlist, stated once and used everywhere:** `ingest-scan`, `github-webhook`, `queue-worker`, `admin-maintenance`, `org-membership`. That is **five of the seven** functions.

The two that must **never** import `_shared/supabaseAdmin.ts` are:

- `ingest-token` — mints a token from an OIDC claim set; every write it performs is to `app.oidc_replay`, which needs no bypass.
- `ai-assist` — reads and writes only as the caller (see the table below), so a compromise of it yields no bypass credential.

**`ai-assist` must not use the service role**, and here is how it avoids needing it:

| Needs | Mechanism |
|---|---|
| Read the finding + its occurrences | `supabase-js` with the caller's JWT → RLS applies |
| Read the org's policy/AI settings | same |
| Read/write the cross-tenant prompt cache | `public.assistant_cache_get/put()` — `SECURITY DEFINER`, checks the caller is a member of *some* org, stores only derived keys and generated text with **no tenant identifiers** |
| Increment the org's daily token budget | `public.assistant_consume_budget(p_org, p_tokens)` — self-checks membership, returns `allowed: false` when exhausted |
| Write the remediation draft | table insert under RLS (`developer`+) |

This is strictly better: a compromise of `ai-assist` yields no bypass credential, and every read it performs is tenant-scoped by the database itself.

Additional rules:

- Never in a `VITE_` variable; CI greps `dist/`.
- Every service-role query carries an explicit `org_id`/`project_id` predicate — RLS will not.
- Rotate on any suspicion.

---

## 9. GitHub App, OIDC and webhooks

### 9.1 App permissions (unchanged)

| Permission | Level |
|---|---|
| Metadata | read |
| Contents / Actions / Pull requests / Checks / Administration | **none** |

Webhooks: `installation`, `installation_repositories`, `repository`. No `push` in v1. PR feedback is posted by the action using the customer workflow's own `GITHUB_TOKEN`.

### 9.2 Install flow

Signed single-use `state` (org id + nonce, 10-minute expiry, server-side) → callback receives `installation_id` → verify with an App JWT (RS256, 10-min `exp`) → bind `installation_id → org_id` → enqueue repo sync → user assigns repos to projects. Uninstall marks `suspended_at`; ingest for that installation is refused immediately.

### 9.3 OIDC validation (your item 3)

`ingest-token` performs **all** of the following. Any failure → `401` with no detail about which check failed (avoid oracles), and an audit entry.

| # | Check | Rule | Why |
|---|---|---|---|
| 1 | **Signature** | RS256 only, against `https://token.actions.githubusercontent.com/.well-known/jwks`. Reject `alg: none` and any HS* algorithm | Algorithm-confusion is the classic JWT bypass |
| 2 | **JWKS caching** | Cache in module scope with TTL; refetch on unknown `kid`, rate-limited to prevent a `kid`-spray amplification | Warm isolates skip a fetch; unknown keys must not become a DoS vector |
| 3 | **Issuer** | `iss === "https://token.actions.githubusercontent.com"` exact string | Prevents a look-alike issuer |
| 4 | **Audience** | `aud === "secureflow-ingest"` exact | Token minted for another relying party is unusable here |
| 5 | **Expiry / not-before** | `exp > now`, `nbf <= now`, clock skew ≤ 60 s, and `now - iat <= 10 min` | Bounds the window for a stolen token |
| 6 | **Replay** | Reject a repeated `jti` (or `run_id:run_attempt` when `jti` is absent), stored in `app.oidc_replay` with TTL = `exp` | Makes an intercepted token single-use |
| 7 | **Repository identity** | `repository_id` (numeric) must equal `repositories.github_repo_id` for the bound project | **IDs are immutable; logins are renamable.** Name-based binding is spoofable by a rename-and-recreate |
| 8 | **Owner identity** | `repository_owner_id` must equal the stored `github_owner_id` of the installation | Prevents a transferred repo inheriting trust |
| 9 | **Project binding** | The resolved project must be active, its installation not suspended, and its repo not archived | Revocation takes effect immediately, not at token expiry |
| 10 | **Branch / event restriction** | `ref_type`/`ref` and `event_name` must be in the project's allowed set (default: any branch of the bound repo, events `push`/`pull_request`/`schedule`/`workflow_dispatch`). `is_pr` is derived from `event_name` and stored | Prevents scans being attributed to a branch they did not come from |
| 11 | **Workflow identity** | `workflow_ref` must begin with `{owner}/{repo}/.github/workflows/` for the bound repo; if a reusable workflow is used, `job_workflow_ref` must equal the published `secureflow-ai/scan-action/.github/workflows/scan.yml@<ref>` | Confirms the caller is a workflow in the right repo, not an arbitrary job |
| 12 | **Key rotation of `sub`** | `sub` is parsed only for logging and the `pull_request` detection; **it is never the authorisation key** | `sub` embeds login names and is rename-sensitive |
| 13 | **Rate limit** | Per `repository_id`, e.g. 60 token exchanges/hour | Token-spray containment |

On success the response is a **15-minute HS256 JWT** containing `project_id`, `repo_id`, `org_id`, `batch_size`, `max_findings`, `max_bytes`, a `token_id`, and `exp`. `ingest-scan` re-verifies binding on **every** batch (a single indexed lookup), so an uninstall or project archive during a scan invalidates the remainder immediately rather than at expiry.

Fallback for non-GitHub CI: a per-project ingest key (`sfk_<prefix>_<secret>`), Argon2-hashed, prefix-indexed, shown once, revocable. Documented as lower assurance.

### 9.4 Webhook function

Verify HMAC-SHA256 with constant-time compare, enforce the 300 s timestamp window, dedupe on `X-GitHub-Delivery`, return `200`. Target < 50 ms CPU. **Never process `installation_repositories` inline** — it can carry thousands of repos and would breach both CPU and wall clock; enqueue it.

---

## 10. Ingestion, deduplication and lifecycle

### 10.1 Pipeline

1. Transport auth → `project_id` from the **token**, never the body.
2. Limits: 2 MB, gzip only, `application/json`, 30 s.
3. Zod schema from `_shared/schema/envelope.ts` (the same module the action serialised with).
4. Semantics: SHA regex, repo matches token, `external_id` uniqueness, scanner allowlist, `batch.index < batch.count == batches_expected`, path safety (no absolute, no `..`, no NUL, no backslash).
5. **Secret guard** (§10.5).
6. `app.ingest_scan_batch(...)` — fingerprinting, upsert, occurrences, batch accounting, audit, `pgmq.send()` — **one transaction**, so a half-written scan cannot exist and no message exists for a scan that did not commit.
7. `202 {scan_id}`. Duplicate `external_id` → `200` existing id. Same id, different content hash → `409`.

`app.ingest_scan_batch` is granted to `service_role` **only** and revoked from `anon`/`authenticated`.

### 10.2 Adapters live in the action

```ts
interface ScannerAdapter {
  id: 'gitleaks' | 'semgrep' | 'trivy' | 'checkov';
  toolVersion(): Promise<string>;
  configHash(): Promise<string>;
  requires(): InputSelector[];   // git-history | source-tree | lockfiles | iac | container-image
  run(ctx: RunContext): Promise<RawResult>;
  normalise(raw: RawResult): FindingRecord[];
  redact(f: FindingRecord): FindingRecord;
}
```

Redaction must happen where raw output exists. The backend holds **no tool-specific parsing** — only the shared schema and a scanner allowlist. Adding ZAP/Syft/zizmor/OSV/Prowler is one folder plus a registry entry; the `InputSelector` abstraction exists so the registry is not redesigned when ZAP (needs a live target) and Prowler (needs cloud credentials) arrive.

### 10.3 Fingerprints

```
fingerprint = sha256(scanner_id|category|rule_id|normalise_path(path)|identity_key)
identity_key = symbol ?? package("ecosystem:name") ?? enclosing_block ?? "file"
```

Computed in `app.finding_fingerprint()`, **not** in Deno. Line numbers excluded so edits above a finding do not create new ones. Server recomputes rather than trusting the client (a malicious client could otherwise collapse all findings into one).

### 10.4 Lifecycle

- New fingerprint in a completed scan → `open` (or `reopened` from `fixed`).
- Present in scan *N*, absent in *N+1*, and: scanner `status = complete` **and all batches received and finding counts reconciled** **and** default branch **and** rule still active → `fixed`.
- Absent for any other reason (failed/partial scanner, missing batch, non-default branch, deleted file) → **no state change**.
- `accepted` / `false_positive` are human states, never auto-closed.
- Only default-branch scans mutate status; PR scans are `ephemeral` (they create occurrences and verdicts, not backlog churn).

### 10.5 Secret guard

Server-side and independent of client redaction, because "the action redacted correctly" cannot be an assumption in a runner we do not control.

- Known prefixes: `ghp_`, `gho_`, `AKIA`, `sk-`, `xox[baprs]-`, `-----BEGIN … PRIVATE KEY-----`, JWT shape `eyJ…`.
- High-entropy runs ≥ 20 chars, with allowlists for commit SHAs, hashes and rule ids.
- Private keys and connection strings.
- Applied to an **allowlisted field set** (`message`, `title`, `references[]`, `package.name`) with a cheap regex prefilter before any entropy maths — a direct consequence of §3.2.
- On match: reject the batch `422`, return field path + rule name only (never the value), write `audit_logs`, and surface a repair hint in the action log.

### 10.6 Severity normalisation

| Tool | Source | Mapping | Limitation |
|---|---|---|---|
| Trivy | CVSS v3 when present, else vendor `Severity` | ≥9.0 critical, 7.0–8.9 high, 4.0–6.9 medium, 0.1–3.9 low | CVSS v4 needs an explicit branch; unknown ≠ low |
| Semgrep | `metadata.severity` → `impact/confidence` → `ERROR/WARNING/INFO` | ERROR→high, WARNING→medium, INFO→low | `ERROR` is **not** critical; naive mapping overstates badly |
| Checkov | Tool severity | passthrough | Rarely emits CRITICAL |
| Gitleaks | None | Rule-class heuristic (private key / cloud root / DB URL → critical; API key → high; fixture → low) | Heuristic; expose the reason and allow policy override |

`raw_severity` always preserved. `fixable` and `in_production_scope` derived and exposed for triage — they reduce noise more than severity does.

---

## 11. Policy engine and CI gate

**One TypeScript evaluator** at `supabase/functions/_shared/policy/evaluator.ts`, imported by the action (bundled by `ncc`) and by nothing else at runtime. Rev 1's TS/Python drift risk does not exist here.

- Evaluation happens **locally in the action**, so the gate survives platform outage.
- Policy bundle fetched at job start, committed `.secureflow/policy.yml` as fallback, **advisory** if neither is available.
- Exit `0` pass / `1` policy failure / `2` scanner-runtime error — keeping 2 distinct from 1 stops a Trivy DB download failure from looking like a regression.
- `scope: new_in_pr` compares against base-branch fingerprints from the bundle; unavailable ⇒ treat all as new **and force advisory**.
- Advisory never blocks. SARIF is always uploaded (free, and the single highest-adoption feature).

`conformance/` vectors remain, now to pin evaluator behaviour across action versions rather than to reconcile two languages.

---

## 12. Queue processing and cost control (your items 1, 2 and 3)

### 12.1 Demand-gated dispatch

The problem: a cron that invokes a worker every 30 s burns invocations forever, mostly on an empty queue.

The design: **`pg_cron` runs SQL, not an HTTP call.** `pg_net` is only called when there is work.

Dispatch is **fire-and-forget**: `net.http_post()` is asynchronous and returns a request ID, not a result. A dispatch that is accepted by Postgres can still time out, return a 5xx, or never reach the worker. The governing principle is that **the work lives in `pgmq`, never in the dispatch** — so a failed dispatch loses nothing and retrying is always safe.

Revision 3.1's gate tested backoff and the worker lease but **not the dispatch itself**. Between the POST and the worker's first write there is a window where neither is set, so the next 30-second tick could fire a second worker. Revision 3.2 closes that with an explicit in-flight state, set *before* the POST. There are now four gates, and all four must be open:

| Gate | Condition | Prevents |
|---|---|---|
| **Demand** | `pgmq.metrics('scan_tasks').queue_length > 0` | Idle invocations |
| **In-flight** | `dispatch_status <> 'pending'` | A second POST while the first is unreconciled |
| **Backoff** | `next_attempt_at <= now()` | Dispatch storms after a failure |
| **Lease** | `worker_lease_until` is null or expired | A second POST while a worker is alive |

A fifth condition is terminal: `dispatch_status = 'halted'` stops automatic dispatch until an operator runs `app.reset_dispatch()`.

#### 12.1.0 The state machine, and the columns that exist

`app.queue_dispatch` is a single row (`id = 1`). This list is canonical: §7.4 repeats it verbatim, and no other column of this table is referenced anywhere in this document.

```
dispatch_status      text         idle | pending | failed | timed_out | halted
last_attempt_at      timestamptz  when app.dispatch_worker() was last called
last_request_id      bigint       net.http_post() return value, used for reconciliation
consecutive_failures int          reset to 0 by a successful dispatch
next_attempt_at      timestamptz  backoff gate
worker_lease_until   timestamptz  set by the worker; NULL when idle
last_error           text
```

| From | Event | To |
|---|---|---|
| `idle` / `failed` / `timed_out` | claim succeeds, POST issued | `pending` |
| `pending` | reconcile: 2xx from the worker | `idle` |
| `pending` | reconcile: 5xx, `timed_out`, `error_msg`, or no response after the grace window | `failed` / `timed_out`, backoff applied |
| `pending` | reconcile: 4xx (bad `dispatch_token`, renamed function) | `halted` + audit — retrying cannot help |
| any non-`idle` | reconcile: `consecutive_failures` would reach 8 | `halted` + audit |
| `halted` | operator runs `app.reset_dispatch()` | `idle` |

`pending` is the only state that blocks dispatch, and it is short-lived **by construction**: the worker acknowledges with `202` before it starts work (§12.2), so `pending` normally resolves on the next tick. Only reconciliation moves a row out of `pending` — the claim never overrides it, so a bug in reconciliation fails loudly (dispatch stalls, depth alarm fires) instead of silently duplicating.

#### 12.1.1 Corrected dispatch SQL

```sql
-- (0) The single place net.http_post() is called (§12.5). Every cron path goes through it,
--     so a pg_net signature change is a one-function edit plus an assertion update.
create or replace function app.dispatch_worker()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url   text;
  v_token text;
begin
  select decrypted_secret into v_url
    from vault.decrypted_secrets where name = 'project_url';
  select decrypted_secret into v_token
    from vault.decrypted_secrets where name = 'dispatch_token';

  return net.http_post(
    url                  := v_url || '/functions/v1/queue-worker',
    headers              := jsonb_build_object(
                              'Content-Type', 'application/json',
                              'X-Dispatch-Token', v_token),
    body                 := '{}'::jsonb,
    timeout_milliseconds := 5000);   -- reachability ack, not a job timeout (§12.1.4)
end;
$$;

revoke all on function app.dispatch_worker() from public, anon, authenticated;

-- (1) RECONCILE the previous dispatch, then (2) CLAIM the next one.
--     One function, one transaction, one cron entry point.
create or replace function app.tick_queue()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now   timestamptz := clock_timestamp();
  v_depth integer;
  v_id    bigint;
  v_req   bigint;
begin
  -- (1) RECONCILE. Only rows still 'pending' are touched; the grace window is 20 s,
  --     shorter than the 30 s tick, so an outcome is always resolved on the next run.
  update app.queue_dispatch d
     set dispatch_status = case
                             when c.status = 'idle' then 'idle'
                             when d.consecutive_failures + 1 >= 8 then 'halted'
                             else c.status
                           end,
         last_error      = c.err,
         consecutive_failures = case when c.status = 'idle'
                                     then 0
                                     else d.consecutive_failures + 1 end,
         next_attempt_at = case when c.status = 'idle'
                                then v_now
                                else v_now + least(
                                       interval '10 minutes',
                                       interval '30 seconds'
                                         * power(2, least(d.consecutive_failures, 5))) end
    from (
      select d2.id,
             case
               when r.id is null
                    and d2.last_attempt_at > v_now - interval '20 seconds'
                 then null                                   -- still inside the grace window
               when r.id is null
                 then 'timed_out'                            -- grace elapsed, no response record
               when r.timed_out
                 then 'timed_out'
               when r.status_code between 200 and 299
                 then 'idle'
               when r.status_code between 400 and 499
                 then 'halted'                               -- configuration fault
               else 'failed'
             end as status,
             coalesce(r.error_msg, 'no response record') as err
        from app.queue_dispatch d2
        left join net._http_response r on r.id = d2.last_request_id
       where d2.dispatch_status = 'pending'
         and d2.last_attempt_at <= v_now - interval '20 seconds'
    ) c
   where d.id = c.id
     and d.dispatch_status = 'pending'   -- a concurrent tick may have resolved it first
     and c.status is not null;

  -- (2) CLAIM. The row lock plus these predicates are what make overlapping ticks safe.
  select coalesce((select queue_length from pgmq.metrics('scan_tasks')), 0)
    into v_depth;
  if v_depth = 0 then
    return null;                          -- demand gate: zero invocations on an empty queue
  end if;

  update app.queue_dispatch d
     set dispatch_status  = 'pending',
         last_attempt_at  = v_now,
         last_request_id  = null,
         last_error       = null
   where d.id = 1
     and d.dispatch_status in ('idle', 'failed', 'timed_out')       -- in-flight gate
     and d.next_attempt_at <= v_now                                 -- backoff gate
     and (d.worker_lease_until is null or d.worker_lease_until <= v_now)
  returning d.id into v_id;

  if v_id is null then
    return null;                          -- gate closed: another tick won the row
  end if;

  -- (3) POST strictly after the pending state is ours. If this raises, the transaction
  --     rolls back and the previous state is restored with no request in flight.
  v_req := app.dispatch_worker();
  update app.queue_dispatch set last_request_id = v_req where id = 1;
  return v_req;
end;
$$;

revoke all on function app.tick_queue() from public, anon, authenticated;

-- One cron entry point. The SQL runs 2,880×/day; net.http_post() runs only when all four gates open.
select cron.schedule('dispatch-queue-jobs', '30 seconds', $$select app.tick_queue()$$);

-- Operator-only escape from 'halted'. Recorded in audit_logs by the caller.
create or replace function app.reset_dispatch()
returns void
language sql
security definer
set search_path = ''
as $$
  update app.queue_dispatch
     set dispatch_status = 'idle',
         consecutive_failures = 0,
         next_attempt_at = clock_timestamp(),
         last_error = null
   where id = 1;
$$;

revoke all on function app.reset_dispatch() from public, anon, authenticated;
```

**Why overlapping cron executions are safe.** `pg_cron` can start a tick while the previous one is still running. Both call `app.tick_queue()`, and both reach the same single row, so the second blocks on the row lock. When the first commits, the second's `UPDATE` re-evaluates its `WHERE` clause against the newly committed row (Postgres `READ COMMITTED` re-check), finds `dispatch_status = 'pending'`, and matches zero rows. `v_id` is null, the function returns, and **no second POST is issued**. The guard is the predicate, not the timing — two ticks in the same millisecond behave identically to two ticks a minute apart.

**Why the order matters.** The claim sets `pending` *before* `net.http_post()` is called, in the same transaction. There is no window in which a request exists but the row still reads `idle`. If the POST raises, the whole transaction rolls back, so the failure is indistinguishable from "the tick never ran" — which is exactly the state that retries safely.

Properties:

- **Empty queue ⇒ zero function invocations.** The cron still runs SQL 86,400×/month, but that is database time, not an Edge Function invocation. Queue depth comes from `pgmq.metrics()`, a cheap count, not a scan of payloads.
- **No duplicate dispatch.** `pending` blocks re-dispatch for exactly as long as the outcome is unknown, and reconciliation is the only thing that clears it.
- **The request ID is retained** in `last_request_id`, which is what makes the outcome knowable at all.
- **No lost work.** The retry trigger is *queue depth*, not a dispatch flag, so a failed dispatch is retried on the next tick after backoff. Nothing is re-enqueued, because nothing was ever removed.
- **No dispatch storms.** `next_attempt_at` applies exponential backoff (30 s doubling to a 10-minute cap) and the lease blocks a new dispatch while a worker is alive.
- **The dispatch token lives in Vault** and is not the service-role key, so the SQL never holds a bypass credential.
- **Latency floor** = cron granularity (30 s worst case). Acceptable because nothing user-visible waits on it.

#### 12.1.2 How a dispatch outcome is detected

`pg_net` is asynchronous: `http_post()` returns a `bigint` request ID immediately and stores the eventual outcome in `net._http_response` (`id`, `status_code`, `timed_out`, `error_msg`, `created`). Reconciliation resolves each `pending` row after a **20-second grace window**, one tick later:

| Observed | Classification | Meaning | Next |
|---|---|---|---|
| `status_code` 2xx | `idle` | The worker was reached and acknowledged | Depth gate decides whether to dispatch again |
| No row after the grace window | `timed_out` | The request never landed (DNS, egress, function removed) or the record was never written | Backoff, then retry |
| `timed_out = true` | `timed_out` | No response inside the 5 s request timeout | Backoff, then retry |
| `status_code` 4xx | `halted` | **Bad dispatch token or removed function** — a configuration fault | Audit entry, no automatic retry |
| `status_code` 5xx / `546` | `failed` | Worker crashed or exhausted CPU | Backoff, then retry |
| `error_msg` not null | `failed` | Transport error | Backoff, then retry |

The 4xx case is deliberately singled out: retrying a rotated token or a renamed function burns invocations and hides the cause, so it halts and audits instead. `pg_net` retains responses for hours, not days, which is why reconciliation runs every 30 s rather than daily — but a purged record degrades to `timed_out`, which is a retry, never a wedge.

#### 12.1.3 Safe retry, and why nothing is lost

The retry unit is the **queue**, not the dispatch. `pgmq` messages stay in the table until a consumer deletes them, so a dispatch failure changes only *latency*. On the next tick after backoff, the demand gate is still true and a fresh dispatch fires.

- **No double-consumption.** `pgmq.read(queue, 180, qty)` hides claimed messages for the **180-second visibility timeout**, so a second worker cannot see a message a live worker is holding (§12.1.4).
- **No duplicate work.** Handlers are idempotent on a natural key (`scan_id:task`) and additionally claim the key in `app.task_claims`, so a re-delivery after a visibility timeout produces the same end state — and usually does no work at all.
- **No unbounded retry.** `read_ct` caps attempts at 5, after which the message is archived with its error recorded (§12.2).
- **No silent stall.** Eight consecutive dispatch failures move the row to `halted`, write `audit_logs 'dispatch.failed'`, and stop auto-retry. The backstop in §12.5 takes over and an operator is expected to act.
- **No wedge.** Every exit from `pending` is decided by reconciliation; if reconciliation itself breaks, dispatch stops and the first alerts to fire are the depth and pending-age assertions (§12.4), not a silent duplicate.

#### 12.1.4 Worker crashes, duplicate workers, and the crash-before-lease case

The worker holds a **lease**, not a lock (an Edge Function cannot be trusted to release anything on crash):

| Event | Effect |
|---|---|
| Request arrives | Token verified → `worker_lease_until = now() + 120 s` → `202` returned |
| Worker still running at ~45 s | Lease refreshed (a plain DB update — **no extra invocation**) |
| Worker exits normally | Lease cleared; `pending` was already resolved to `idle` by the next reconcile |
| **Worker crashes before setting the lease** | No `202` reaches `pg_net`, so the row stays `pending` and reconciliation classifies it `timed_out` after the grace window. Backoff applies, then the next claim re-dispatches. The worker never read a message, so depth is unchanged and nothing is lost — the only cost is one dispatch cycle |
| Worker crashes after the lease, before reading | Lease expires within 120 s; depth reopens the gate; messages were never read, so they are still visible |
| Worker crashes after reading, before deleting | Lease expires; messages reappear when the 180 s VT elapses; `read_ct` increments; the handler is a no-op the second time |
| Two workers overlap anyway | `pgmq` gives each message to one consumer; `app.task_claims` and natural keys make the overlap harmless |

The lease is a **latency** optimisation, not a correctness requirement. Correctness rests on the visibility timeout plus idempotent handlers. That ordering matters: a lease bug costs a delay, never data.

**Why a lease alone cannot prevent duplicates.** A lease is written by the worker *after* it starts; it therefore cannot cover the interval between "the request was sent" and "the worker wrote its first row" — the exact window that produced Revision 3.1's duplicate dispatch. That window is covered by the `pending` state (dispatch side) and, on the processing side, by the VT plus `app.task_claims` (neither of which depends on the worker being well behaved).

### 12.2 Worker behaviour, execution budget and visibility timeout

**The invocation budget is 90 seconds of wall clock.** The platform allows 150 s on Free and 400 s on Pro, but the worker enforces its own shorter deadline so that headroom exists above it on every plan — and so the visibility timeout can be set once, safely.

| Quantity | Value | Why |
|---|---|---|
| Edge Function CPU | 2 s, fixed on all plans | The binding limit for handler work; a 10-message batch is ~0.5 s |
| Edge Function wall clock | 150 s Free / 400 s Pro | Hard kill by the platform |
| **Worker wall budget** | **90 s**, self-imposed | 60 s of headroom on the strictest plan |
| Stop reading new messages at | t = 75 s | The last batch finishes inside the budget |
| **`pgmq` visibility timeout** | **180 s**, set on every read | 2× the wall budget, so a message cannot resurface while its consumer may still run |
| Worker lease | 120 s, refreshed at 45 s | Dispatch pacing only |
| `pg_net` request timeout | 5 s | The worker acks in milliseconds; this tests reachability, not the job |

Handler sequence:

1. Verify `X-Dispatch-Token` in constant time. Wrong token ⇒ `401`, no lease, no work.
2. `update app.queue_dispatch set worker_lease_until = now() + interval '120 seconds' where id = 1` — **before** any read.
3. Return `202 { accepted: true }` immediately and do the batch under `EdgeRuntime.waitUntil(promise)`. The acknowledgement is what makes `pending` short-lived and what keeps `pg_net`'s 5 s timeout meaningful. The background promise is still bounded by the **same** wall-clock, CPU and memory limits, and the caller's idle timeout (150 s) is not affected by it. Supabase documents `waitUntil` as the supported way to finish work after a response, but also warns not to assume it is present, so the worker guards the call: `typeof EdgeRuntime?.waitUntil === 'function'` ⇒ background, otherwise process before responding. The guarded path is slower but still correct, because the 90 s budget is under the 150 s idle timeout; CI asserts one of the two paths exists and that a 90 s batch completes either way.
4. Read up to **10** messages: `select * from pgmq.read('scan_tasks', 180, 10)`.
5. Per message: claim `scan_id:task` in `app.task_claims`, do the work, `pgmq.delete(msg_id)` **after** the data commit. On throw, do not delete — the VT returns it.
6. After 5 attempts (`read_ct`), `pgmq.archive` into `a_scan_tasks` with the error recorded in `audit_logs`. Archive, never delete: evidence survives for inspection and replay.
7. Refresh the lease at t ≈ 45 s; stop reading at t ≈ 75 s; exit by t ≈ 90 s.
8. The worker writes **exactly one column** of `queue_dispatch`: `worker_lease_until`. It never touches `dispatch_status`, `last_attempt_at`, `next_attempt_at` or `last_request_id` — those belong to `app.tick_queue()` alone.

The claim, which is what prevents duplicate processing without depending on the lease:

```sql
insert into app.task_claims (task_key, worker_id)
values (v_key, v_worker)
on conflict (task_key) do update
   set worker_id = excluded.worker_id, claimed_at = now()
 where app.task_claims.completed_at is null
   and app.task_claims.claimed_at < now() - interval '5 minutes'
returning task_key;   -- no row: already completed, or actively held by another invocation
```

No row returned means *someone else owns it or it is done* — the worker skips the message and deletes it only if `completed_at` is set. `task_claims` is pruned by `admin-maintenance` after 7 days.

**If the worker exceeds its expected duration.** It stops reading at 75 s and finishes what it holds; that is the normal path. If it is killed at 150 s anyway: no delete happened, so the messages reappear when the VT expires at 180 s, `read_ct` increments, and the handler is idempotent. Repeated overruns surface as `read_ct > 2` in §12.3, which is the signal to split the job — not to lengthen the timeout.

**No heartbeat, no per-message VT extension.** `pgmq.set_vt()` exists, but wanting it means a single job needs more than 90 s, which is a design defect: the answer is more, smaller messages. The only VT in the system is the 180 s passed to every `read`.
### 12.3 Failed-job inspection

- Queue depth: `select queue_name, queue_length from pgmq.metrics_all();`
- In-flight/retrying: `select msg_id, read_ct, enqueued_at, message from pgmq.q_scan_tasks where read_ct > 0;`
- Dead letters: `select * from pgmq.a_scan_tasks order by enqueued_at desc limit 50;`
- Correlated failures: `select * from audit_logs where action like 'job.failed%' order by created_at desc limit 50;`
- Dispatch state: `select dispatch_status, last_attempt_at, last_request_id, consecutive_failures, next_attempt_at, worker_lease_until, last_error from app.queue_dispatch;`
- Stuck claims: `select task_key, worker_id, claimed_at from app.task_claims where completed_at is null and claimed_at < now() - interval '10 minutes';`

An MVP admin screen is **not** required; documented queries plus the audit log are sufficient. Flagged in §21 as an optional later surface.

### 12.4 Expected monthly invocations, and the daily dispatch assertions

Assumptions: 10 repositories, 5 scans/day each (50 scans/day), ~1,000 findings/scan ⇒ 4 batches + 1 token exchange = 5 invocations per scan. 30-day month.

| Source | Rate | Monthly |
|---|---|---|
| `ingest-token` | 50/day | 1,500 |
| `ingest-scan` | 200/day | 6,000 |
| `github-webhook` | ~2/day | 60 |
| `queue-worker` | ≤ 50/day (one per scan batch group) | 1,500 |
| `ai-assist` | ~10/day | 300 |
| `org-membership` | ~1/day | 30 |
| `admin-maintenance` | 1/day | 30 |
| Cron dispatch (idle) | **0** — gated | **0** |
| **Total** | | **≈ 9,400** |

≈ **1.9 %** of the 500,000 free allowance. At 10× that traffic (~94,000) it is still 19 %. In steady state the design is two orders of magnitude clear of the ceiling, which is why the queue work is about *avoiding waste* rather than rationing.

The dispatch arithmetic behind the `queue-worker` row: one invocation per batch group, plus at most ~6 retries per hour during a failure chain (`next_attempt_at` doubling to a 10-minute cap). Reconciliation is SQL, not an invocation; the lease refresh is a database update, not a call. One bounded exception: while messages are hidden by the 180 s visibility timeout after a crash, the queue still reports depth, so up to ~6 acknowledgement-only invocations can occur before the messages become visible again. That is a handful of invocations per incident, not a loop.

The residual cost risk is not volume but pathology: a handler that re-enqueues its own job, a dispatch retried in a loop, or a `pending` row that never resolves. All three are caught by (a) idempotency keys and `app.task_claims`, (b) the 5-attempt archive rule, and (c) the daily assertions below.

#### Daily dispatch assertions (`admin-maintenance`)

Each query returns rows **only on a violation**; a non-empty result writes `audit_logs 'dispatch.anomaly'` and fails that maintenance run. They use only columns that exist in §12.1.0.

```sql
-- (a) No dispatch with an empty queue: proves the demand gate is what fires, not a stored flag.
select 'dispatch_on_empty_queue' as check, d.last_attempt_at, q.queue_length
  from app.queue_dispatch d,
       lateral (select queue_length from pgmq.metrics('scan_tasks')) q
 where q.queue_length = 0
   and d.last_attempt_at > now() - interval '1 hour';

-- (b) Nothing stuck in flight: 'pending' must resolve within one grace window plus slack.
select 'dispatch_stuck_pending' as check, d.last_attempt_at, d.last_request_id
  from app.queue_dispatch d
 where d.dispatch_status = 'pending'
   and d.last_attempt_at < now() - interval '2 minutes';

-- (c) Backoff never exceeds the documented cap.
select 'dispatch_backoff_too_long' as check, d.next_attempt_at
  from app.queue_dispatch d
 where d.next_attempt_at > now() + interval '11 minutes';

-- (d) 'halted' is a human decision, not a steady state.
select 'dispatch_halted' as check, d.consecutive_failures, d.last_error
  from app.queue_dispatch d
 where d.dispatch_status = 'halted';
```

---

### 12.5 The `pg_net` dependency

`pg_net` is the piece that turns a cron tick into an HTTP call, and it is **currently documented by Supabase as beta**, with the explicit warning that "function signatures may change". The design therefore treats it as a replaceable edge, not a stable foundation.

**Setup.**

```sql
create extension if not exists pg_net;   -- first migration, before any cron job is created
```

The extension installs into the `net` schema. On hosted Supabase it can also be enabled from the dashboard's Extensions page; the migration form is used so the dependency is explicit and versioned with the code.

**Compatibility assertions** — a CI job and a migration assertion, both failing the build rather than failing silently at 3 a.m.:

```sql
-- 1. extension present, and the version we tested against
select extversion from pg_extension where extname = 'pg_net';

-- 2. the exact signature we call still exists
select proname, pg_get_function_identity_arguments(oid)
  from pg_proc
 where proname = 'http_post' and pronamespace = 'net'::regnamespace;

-- 3. the response table still has the columns reconciliation depends on
select column_name from information_schema.columns
 where table_schema = 'net' and table_name = '_http_response';
```

Expected: `extversion` recorded in the ADR and asserted at deploy; one `net.http_post` overload taking `(text, jsonb, jsonb, integer)`; `_http_response` containing `id`, `status_code`, `timed_out`, `error_msg`, `created`. If any assertion fails, the deploy stops — this is the mechanism that catches a signature change before production.

**Blast-radius reduction.** All `net.http_post` calls go through one wrapper, `app.dispatch_worker()`, so a signature change is a one-function edit plus the assertion update. Cron jobs call the wrapper, never `net.*` directly.

**Failure and recovery.**

| Failure | Detection | Response |
|---|---|---|
| Signature change on upgrade | CI assertion (§ above) | Patch `app.dispatch_worker()`; no other code changes |
| Extension unavailable / dropped | `cron.job_run_details` shows the dispatch job erroring; `last_request_id` stays null; reconcile marks `failed` | Re-enable the extension; queue is intact throughout |
| `http_post` raises at runtime | Cron row shows an exception each tick | Fix or fall back (below) |
| Silent non-delivery | No `net._http_response` row within the 20 s grace window | Classified `timed_out`, retried with backoff |

**Fallback when `pg_net` is unusable.** The degraded path requires **no new service**: a GitHub Actions workflow (`queue-backstop.yml`, hourly) posts to `queue-worker` with the same `DISPATCH_TOKEN` **only when queue depth > 0**. Cost is negligible (≤ 24 invocations/day) and it reuses the scheduler already present for §13. Latency degrades from ~30 s to ≤ 1 hour, which is acceptable because nothing user-visible rides the queue. Supabase's own scheduled-function feature is **not** a fallback for this case: it is implemented on `pg_net`, so it fails for the same reason.

---

## 13. Database health monitoring (your item 1)

### 13.1 What this can and cannot do

Supabase pauses Free-plan projects after ~7 days without database activity. A daily external query **resets the activity clock in practice**, but:

> **Health monitoring does not guarantee prevention of pausing.** Supabase does not publish the exact inactivity heuristic, and pausing can still occur for reasons outside our control (billing state, platform maintenance, a policy change, or a failed scheduled run). The only guaranteed mitigation is a paid plan. This monitoring is a **detection and mitigation** measure: it keeps the project warm on a best-effort basis and tells us promptly if the project has paused or the database is unreachable.

Additional honest caveats:

- GitHub Actions scheduled workflows can be delayed and are **disabled after 60 days of repository inactivity** — a dormant repo silently stops its own health check. Mitigation: the manual `workflow_dispatch` option, and a note to re-enable after long gaps. (An uptime service is an optional second source; not adopted for MVP to avoid a new dependency.)
- A paused project cannot un-pause itself: Edge Functions and `pg_cron` also stop, so the monitor must be **external**. That is precisely why this lives in GitHub Actions rather than in `pg_cron`.

### 13.2 Constraints honoured

| Requirement | How |
|---|---|
| Genuine lightweight database query | `rpc/health` executes SQL against Postgres and returns `now()`; it proves the database — not merely the API gateway — responds |
| Log timestamp, project identifier, result | Structured line + GitHub step summary; project ref parsed from the URL (not secret) |
| Retry and failure reporting | 3 attempts with backoff; non-zero exit on failure, `::error::` annotation, step summary marked failed |
| Manual administrator option | `workflow_dispatch` input, with a named environment for reviewer gating |
| **No dummy records** | **Read-only.** `health()` performs no INSERT; no heartbeat table exists |
| **No service-role credentials** | Uses only the **publishable key** (`sb_publishable_...`), which maps to the `anon` role and cannot bypass RLS even if leaked |
| **Correct key transport** | Key sent as `apikey: ...` **only**. No `Authorization: Bearer` header, because the publishable key is not a JWT |

The key model matters and is worth stating plainly: the publishable key is *designed* to be public and carries the `anon` role's privileges; the secret key (`sb_secret_...`) is a full RLS bypass. Only the former appears anywhere near CI.

One subtlety that makes the second point enforceable rather than aspirational: the publishable key is **not a JWT**, so `Authorization: Bearer sb_publishable_...` is rejected. Sending it as a Bearer token would produce a `401` that looks like an outage. The `apikey` header alone is the correct and sufficient credential.

### 13.3 The `health()` RPC

```sql
-- public.health: read-only liveness probe. No table access, no tenant data.
create function public.health()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'ok', true,
    'db_time', now(),
    'schema_version', 1
  );
$$;

revoke all on function public.health() from public;
grant execute on function public.health() to anon, authenticated;
```

Notes:

- `security invoker` — it needs no elevated rights, so it should not have them. The escalation surface is zero.
- Touches no table, so it cannot scan, cannot leak, and costs microseconds.
- Returns only server time and a static marker. No project id, no tenant id, no version of Postgres.
- `anon` execute is deliberate: this is the only anonymous-callable surface, and it discloses nothing.

**Confirmed accessibility for the publishable key.** A request carrying only `apikey: sb_publishable_...` is executed as the `anon` role and reaches `public.health()`, because:

- the function is in the API-exposed `public` schema;
- `execute` is granted to `anon`;
- it requires no argument and touches no table, so RLS has nothing to enforce.

**Confirmed non-disclosure.** The response is `{ok, db_time, schema_version}` — a boolean, the server clock, and a static integer. It reveals no tenant, project, organisation, row count, table name, Postgres version or extension list. `db_time` is the only genuinely dynamic value, and it is also the proof that a real query executed against the database.

This is only safe because `anon` holds **no table privileges**. That is now a CI assertion, not a convention:

```sql
-- must return zero rows: anon may not SELECT/INSERT/UPDATE/DELETE any public table
select table_schema, table_name, privilege_type
  from information_schema.role_table_grants
 where grantee = 'anon' and table_schema = 'public';
```

Without that assertion, one stray `grant select ... to anon` would turn a public key into a data-leak surface — and the health check would still pass.

### 13.4 The workflow

`.github/workflows/db-health.yml`:

```yaml
name: Database health check

on:
  schedule:
    - cron: "17 6 * * *"        # daily; off the top of the hour to avoid cron congestion
  workflow_dispatch:
    inputs:
      reason:
        description: "Why is this manual check being run?"
        required: false
        default: "manual verification"

permissions:
  contents: read

concurrency:
  group: db-health
  cancel-in-progress: false

jobs:
  health:
    runs-on: ubuntu-24.04
    timeout-minutes: 5
    environment: db-health          # optional: add required reviewers for manual runs
    steps:
      - name: Probe database
        env:
          SUPABASE_URL: ${{ secrets.SUPABASE_URL }}
          SUPABASE_PUBLISHABLE_KEY: ${{ secrets.SUPABASE_PUBLISHABLE_KEY }}
        run: |
          set -uo pipefail

          if [ -z "${SUPABASE_URL:-}" ] || [ -z "${SUPABASE_PUBLISHABLE_KEY:-}" ]; then
            echo "::error::SUPABASE_URL or SUPABASE_PUBLISHABLE_KEY secret is not set"
            exit 1
          fi

          case "$SUPABASE_PUBLISHABLE_KEY" in
            sb_publishable_*) : ;;
            *) echo "::error::SUPABASE_PUBLISHABLE_KEY does not look like a publishable key (expected sb_publishable_...)"
               exit 1 ;;
          esac

          project_ref="$(printf '%s' "$SUPABASE_URL" | sed -E 's#^https://([^.]+)\..*#\1#')"
          endpoint="${SUPABASE_URL%/}/rest/v1/rpc/health"

          # Each attempt records two independent facts:
          #   rc   = curl's process exit status (0 = the exchange completed, whatever the answer was)
          #   code = the HTTP status curl received, or "000" when nothing came back at all
          # They are never merged. A non-zero rc means the transport failed, and "000" is then
          # just curl's own write-out for "no response" — not a second, separate failure signal.
          transport_failures=0
          http_failures=0
          last_kind="none"
          last_detail="no attempt run"

          for attempt in 1 2 3; do
            ts="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
            rm -f /tmp/health.json /tmp/health.err

            code="$(
              curl -sS -o /tmp/health.json -w '%{http_code}' \
                   --connect-timeout 5 --max-time 15 --retry 0 \
                   -X POST "$endpoint" \
                   -H "apikey: ${SUPABASE_PUBLISHABLE_KEY}" \
                   -H "Content-Type: application/json" \
                   -d '{}' 2>/tmp/health.err
            )"
            rc=$?

            # If curl never reached write-out, the substitution is empty. Normalise, but keep rc.
            [ -z "${code:-}" ] && code="000"

            if [ "$rc" -eq 0 ] && [ "$code" = "200" ] \
               && grep -q '"ok"[[:space:]]*:[[:space:]]*true' /tmp/health.json 2>/dev/null; then
              db_time="$(sed -n 's/.*"db_time"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' /tmp/health.json)"
              echo "timestamp=$ts project=$project_ref attempt=$attempt transport=ok http=$code result=ok db_time=${db_time:-unknown}"
              {
                echo "## Database health check"
                echo ""
                echo "| Field | Value |"
                echo "| --- | --- |"
                echo "| Result | **OK** |"
                echo "| Timestamp (UTC) | \`$ts\` |"
                echo "| Project | \`$project_ref\` |"
                echo "| Attempt | $attempt of 3 |"
                echo "| HTTP status | \`$code\` |"
                echo "| db_time | \`${db_time:-unknown}\` |"
              } >> "$GITHUB_STEP_SUMMARY"
              exit 0
            fi

            # Classify the failure. Transport first: if curl exited non-zero, its HTTP code
            # (usually "000") carries no information and must not be reported as an HTTP error.
            if [ "$rc" -ne 0 ]; then
              kind="transport"
              detail="curl exit $rc"
              if [ -s /tmp/health.err ]; then
                detail="$detail: $(tr -d '\r' < /tmp/health.err | tr '\n' ' ')"
              fi
              transport_failures=$(( transport_failures + 1 ))
            else
              kind="http"
              detail="HTTP $code"
              if [ "$code" = "000" ]; then
                detail="$detail (curl exited 0 but reported no status)"
              elif [ -s /tmp/health.json ]; then
                detail="$detail body: $(tr -d '\r\n' < /tmp/health.json | cut -c1-300)"
              fi
              http_failures=$(( http_failures + 1 ))
            fi

            last_kind="$kind"
            last_detail="$detail"
            echo "timestamp=$ts project=$project_ref attempt=$attempt kind=$kind http=$code curl_rc=$rc result=failed"
            echo "::warning::attempt $attempt failed ($kind): $detail"

            if [ "$attempt" -lt 3 ]; then
              sleep $(( attempt * 20 ))
            fi
          done

          {
            echo "## Database health check — FAILED"
            echo ""
            echo "| Field | Value |"
            echo "| --- | --- |"
            echo "| Result | **FAILED** |"
            echo "| Timestamp (UTC) | \`$(date -u +%Y-%m-%dT%H:%M:%SZ)\` |"
            echo "| Project | \`$project_ref\` |"
            echo "| Attempts | 3 (all failed: $transport_failures transport, $http_failures HTTP) |"
            echo "| Last failure | $last_kind — $last_detail |"
            echo ""
            if [ "$transport_failures" -eq 3 ]; then
              echo "All three attempts failed at the transport layer, so no HTTP response was ever received."
              echo "Most likely: project paused, DNS or egress blocked, or an unreachable \`SUPABASE_URL\`."
            else
              echo "The endpoint answered. Most likely: key rotated or revoked, \`public.health()\` dropped or renamed,"
              echo "or the RPC's grants changed."
            fi
            echo "See the runbook: restore a paused project, then re-run this workflow via 'Run workflow'."
          } >> "$GITHUB_STEP_SUMMARY"
          echo "::error::database health check failed after 3 attempts for project $project_ref (last: $last_kind — $last_detail)"
          exit 1
```

Design notes:

- The key travels **only** in the `apikey` header — never in a URL (those appear in logs and proxy traces) and never as `Authorization: Bearer`, which the platform rejects for a non-JWT key.
- The `sb_publishable_` prefix check fails fast if someone pastes an `sb_secret_...` key: the workflow refuses to run rather than sending a bypass credential from CI.
- Secrets are referenced through `env:`, not interpolated into the shell text, so no `secrets` expression is ever printed.
- **Transport and HTTP are reported separately.** `rc` is curl's process exit status; `code` is the HTTP status it received. `|| echo "000"` is gone: curl already writes `000` through `-w` when nothing answers, so the old pattern could append a second `000` and turn a transport failure into a malformed comparison. A non-zero `rc` is now reported as `kind=transport` with the curl exit code and its stderr, and an HTTP status is reported as `kind=http` only when curl exited 0.
- The step summary distinguishes the common cases: three transport failures point at pausing, DNS or egress; an answered endpoint points at a rotated key or a missing `health()` RPC.
- Failure is a real failure (exit 1 + annotation + failed summary), so it shows up as a red run and can drive notifications.
- 3 attempts with 20 s / 40 s backoff tolerates transient egress blips and cold starts without masking a true outage.

Repository secrets required: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`. Neither is sensitive in the way a secret key is, but both are stored as secrets so they are not baked into the repo and can be rotated without a commit.

### 13.5 Restoring a paused Supabase project

1. Sign in to the Supabase dashboard and open the project.
2. If the project shows **Paused**, choose **Restore project** and confirm.
3. Wait for status **Active** (typically a few minutes). While paused, Edge Functions, `pg_cron` and the API are all unavailable — no amount of retrying will help.
4. Re-run the health workflow manually: **Actions → Database health check → Run workflow**. Confirm `result=ok` and a sensible `db_time`.
5. Check that no data was lost: historical rows are retained while paused, but confirm per your plan's current retention policy in the dashboard rather than assuming.
6. If restore fails or the project is not recoverable, restore from your latest backup or upgrade the plan, then reassess whether Free tier remains viable.

**To avoid recurrence:** upgrade to Supabase Pro (~$25/mo), which removes inactivity pausing. That is the only guaranteed fix; §13.1 states why monitoring cannot promise it.

### 13.6 Keeping the schedule alive

A scheduled workflow is a single point of failure that fails **silently**: if GitHub disables it, the health check stops running, the project eventually pauses, and nothing reports a problem — because the reporter is the thing that stopped. So the schedule itself needs checking.

**Why it can stop:**

- **60-day inactivity.** GitHub disables scheduled workflows in repositories with no activity for 60 days. A dormant repo silently loses its health check.
- **Default branch only.** Scheduled triggers run from the default branch; deleting or renaming `.github/workflows/db-health.yml` there ends the schedule with no error elsewhere.
- **Fork/clone.** Schedules are per-repository; a fork does not inherit them (and would have no secrets).
- **Human disablement.** Someone turning it off during an incident and not turning it back on.

**How to check it is still enabled.**

```bash
# 1. List workflow state — a disabled workflow shows state "disabled_manually"
gh workflow list --all

# 2. Machine-readable, for a monitoring script
gh api "repos/{owner}/{repo}/actions/workflows" \
  --jq '.workflows[] | select(.path | endswith("db-health.yml")) | {name, state, path}'

# 3. Has it actually run recently? (empty output = it has not)
gh run list --workflow=db-health.yml --limit 5 --json conclusion,createdAt
```

**How to restore it.**

```bash
gh workflow enable db-health.yml      # or: Actions tab → select workflow → "Enable workflow"
time gh run list --workflow=db-health.yml --limit 1   # then trigger one immediately
time gh workflow run db-health.yml -f reason="re-enabled after inactivity"
```

Re-enabling does **not** back-fill missed runs; trigger a manual run immediately and confirm `result=ok` in the summary.

**Routine.** A quarterly check (documented in the runbook, not automated to avoid yet another moving part): run check (1), confirm at least one run in the last 24 hours, and confirm the project is not paused. If the repository is expected to be dormant for months, either accept that the project will pause and restore it on return, or run the workflow from a repository that stays active.

This is the same caveat as §13.1, restated in operational form: **the schedule is best-effort infrastructure.** The manual `workflow_dispatch` path always works regardless of schedule state, which is why it is retained.

---

## 14. AI assistant

Placement: `ai-assist`, called synchronously by the browser, **without** service role (§8). Principles unchanged:

- **Provider-agnostic adapter** — `AIProvider.complete(messages, maxTokens, timeout)`, one OpenAI-compatible implementation, chosen by env var.
- **Curated knowledge base first** (~200 hand-written rule explanations, free and instant); the LLM is the fallback for unknown rules. Cheapest, fastest and least hallucination-prone part of the design.
- **No source code to the LLM in the MVP.** Context allowlist: `rule_id`, category, language, file basename, truncated message, `package@version`, severity. Never org/repo names, authors, secrets or file contents. Enforced by capability too: the App holds no `contents` permission.
- **Cache** keyed by `sha256(rule_id|tool_version|language|package_major|prompt_version)`, cross-tenant, containing no tenant identifiers.
- **Budget**: per-org daily tokens via `assistant_consume_budget`, per-user rate limit, 20–30 s timeout, one retry, circuit breaker that disables the panel for 5 minutes on repeated failure.
- **Output safety**: markdown sanitised with raw HTML disabled, rendered as text, never executed, stored as plain text, drafts only with human approval.
- **Degradation**: `AI_PROVIDER=disabled` hides the feature; every other flow is unaffected and this is asserted by a test.
- **Pre-warming** is a `queue-worker` job for the top findings of a scan — not `EdgeRuntime.waitUntil` on the ingest request. Rev 2 mixed these; the queue is the correct place, and it keeps the ingest CPU budget free of AI latency.

---

## 15. Testing strategy

| Layer | What | Tooling |
|---|---|---|
| Static | typecheck + lint across frontend, action, functions, `_shared` | `tsc --noEmit`, `eslint`, `deno check`, `deno lint`, `deno fmt --check` |
| Portability | `_shared` compiles under both the Node and Deno libs | dual `tsc`/`deno check` — proves the shared module is genuinely portable |
| Unit (shared) | fingerprint stability, severity mapping, policy evaluator | Vitest + `deno test` |
| Unit (action) | normalisers against checked-in **golden JSON from real tool runs** | Vitest |
| Unit (functions) | handlers with mocked clients; batch accounting; `546/504/422` classification | `deno test` |
| Security | **redaction fuzz** — payloads with known secret patterns must never appear in serialised output, and the guard must reject | `fast-check` on both sides |
| **CPU budget** | measured CPU for a 250-finding batch with timing assertion | **Release blocker** |
| **RLS + RPC** | pgTAP: every table × role × tenant → zero rows; every `SECURITY DEFINER` RPC as a non-member → denied; every table/view asserted to have RLS / `security_invoker` | pgTAP vs `supabase start` |
| Integration | end-to-end ingest; idempotent retry; `409`; **missing batch → `partial` → no auto-close** | `supabase start` + `deno test` |
| AuthN | OIDC: wrong `aud`, wrong `repository_id`, wrong `repository_owner_id`, expired, replayed `jti`, suspended installation, archived project → 401/403; webhook bad HMAC → 401 | `deno test` |
| Contract | one Zod schema validated by action serializer **and** function deserialiser | `_shared` |
| E2E | signup → personal org → connect GitHub (mocked) → project → triage → policy edit | Playwright vs a Netlify preview build |
| Live gate | nightly: action vs a fixture repo; assert exit codes 0/1/2 and a landed valid envelope | GitHub Actions |
| Health | the §13 workflow is itself a test; a deliberately invalid URL must fail it | GitHub Actions |

CI runs against a local Supabase stack (`supabase start`), so no hosted connection is needed — consistent with "do not connect external services" until you approve.

**Release blockers:** pgTAP RLS/RPC matrix, redaction fuzz, CPU budget test.

---

## 16. Cost assumptions (corrected)

| Item | Plan | Included | Breaks first at |
|---|---|---|---|
| Netlify | Free | 100 GB bandwidth/mo, 300 build min/mo, previews | Heavy dashboard bandwidth — unlikely early |
| Supabase | Free | 500 MB DB, 5 GB egress, 500K invocations, 100 functions, 1 GB Storage | **Pauses after ~7 days inactivity** |
| Supabase Pro | ~$25/mo | No pausing, 8 GB DB, 250 GB egress, 2M invocations | **The only recurring cost on the roadmap** |
| AI provider | Free tier | Varies | Free tiers may train on submitted data; acceptable only because we send rule metadata, never code |
| GitHub Actions | Customer's | — | Their minutes; state it in onboarding |

Corrected invocation maths (§12.4): ~9,400/month at the modelled volume ≈ **1.9 %** of the free allowance. Rev 2's "2.6M/month from cron" was an arithmetic error (that figure assumes a 1-second interval); with demand-gating, idle cron costs **zero** invocations. Netlify Functions are not used at all.

The genuine cost risks are therefore **not** invocations: they are (a) the Free-plan pause, (b) database size growth from `finding_occurrences`, and (c) AI spend. All three are bounded by policy in §14 and §12.

Revision 3.2 adds **no** cost and removes a class of waste. Dispatch retries are bounded by exponential backoff (at most ~6 per hour per failure chain, and only while work is actually pending); reconciliation is SQL rather than an invocation; the lease refresh is a database update rather than a call; and the `pg_net` backstop is ≤ 24 invocations/day. The in-flight gate removes the duplicate dispatches that Revision 3.1 could still produce, so the model above is now an upper bound rather than an estimate. The demand-gated property is preserved exactly — an empty queue still dispatches nothing.

---

## 17. Risks

| # | Risk | Impact | Mitigation |
|---|---|---|---|
| 1 | **2 s CPU ceiling breached by ingest** | `546`, scan `partial`, gate degrades | 250-finding batches, SQL fingerprints, single-RPC upsert, prefiltered entropy scan, CPU test as release blocker |
| 2 | **Dropped batch read as "fixed"** | False sense of security | `batches_expected` + `findings_expected/received` reconciliation; auto-close requires both |
| 3 | **RLS is the only gate on read paths** | Cross-tenant exposure | Same-migration RLS, CI assertion over `pg_class`/`pg_policies`/views, pgTAP matrix, no `USING (true)` |
| 4 | **`SECURITY DEFINER` RPC omits a tenant check** — RLS will not save it | Cross-tenant write | Every RPC takes `org_id`, self-checks, pinned `search_path = ''`; pgTAP calls each as a non-member |
| 5 | **Service-role key reaches the browser** | Total compromise | Never in `VITE_`; CI greps `dist/`; 5-function allowlist enforced by grep; `ai-assist` excluded by design |
| 6 | **OIDC binding by name instead of ID** | Repo rename/recreate hijack | `repository_id` + `repository_owner_id` numeric binding (§9.3 rows 7–8) |
| 7 | **Queue dispatch pathology** (re-enqueue loop) | Cost, latency | Idempotency keys + `app.task_claims`, 5-attempt archive, daily assertions on `last_attempt_at` with an empty queue (§12.4) |
| 8 | **No resident worker ⇒ latency floor** | Pre-warm/notifications up to 30 s late | Nothing user-visible rides the queue; `ai-assist` is synchronous |
| 9 | **PostgREST exposes an unexpected object** | Data leak | `app` schema unexposed; CI assertion; `config.toml` review |
| 10 | **Secret leak via a compromised action** | Catastrophic | Server-side guard, Gitleaks fields never serialised, fuzz tests |
| 11 | **Supabase Free project pauses** | Product appears broken | §13 monitoring + runbook; Pro is the guaranteed fix; §13.1 caveat stated to users |
| 12 | **Scanner noise → abandonment** | No adoption | Advisory-first default, normalisation, `fixable` filters, baseline diffing |
| 13 | **Scanner supply chain** (`@v1` tag hijack) | RCE in customer repo | SHA pinning everywhere, signed releases, minimal deps, SBOM |
| 14 | **AI cost/hallucination** | Budget, trust | KB-first, cache, budgets, breaker, human-gated drafts |
| 15 | **Prompt injection via finding text** | Bad output | No tools, no execution, sanitised, human-approved, untrusted content delimited |
| 16 | **Deno bundle over 20 MB / 5 MB server-side** | Deploy fails | Minimal deps, deploy via CLI, CI size check |
| 17 | **Preview deploy pointed at production Supabase** | Test data in prod | Non-production context for previews |
| 18 | **`pg_net` is beta and its signature may change** | Dispatch stops silently; queued work stalls | Single wrapper `app.dispatch_worker()`; CI assertions on version and signature; request-ID reconciliation; GitHub Actions backstop (§12.5) |
| 19 | **Dispatch fails but the queue looks fine** | Jobs stall with no error | Reconciliation against `net._http_response` every 30 s; 4xx → `halted`; 8-failure audit alarm; queue-depth re-arm (§12.1.1) |
| 20 | **Duplicate workers after a crash** | Wasted invocations, possible double work | `pending` in-flight gate prevents the second POST; `pgmq` 180 s visibility timeout and `app.task_claims` prevent the second *processing*; lease (120 s) only paces dispatch (§12.1.4) |
| 23 | **Worker exceeds its wall budget** | Job never completes; message churn | 75 s stop-reading and 90 s exit deadline; VT (180 s) longer than any permitted invocation; `read_ct` cap 5; overruns are a signal to split the job, not to extend the timeout (§12.2) |
| 21 | **`anon` accidentally granted table privileges** | Publishable key becomes a data-leak surface | CI assertion that `anon` holds no privileges on any `public` table (§13.3) |
| 22 | **Scheduled health check silently disabled** | Project pauses undetected | §13.6 checks (`gh workflow list`), quarterly routine, manual path retained |

---

## 18. Roadmap

**Phase 0 — Foundations**
`frontend/ supabase/ action/ conformance/ docs/`; `netlify.toml`; CLI config with per-function `verify_jwt`; `_shared/` portability check; lint/typecheck/CI; `.env.example`; ADRs; **`public.health()` + `db-health.yml`** (small, self-contained, immediately useful).
*Acceptance:* CI green; `_shared` compiles for Node **and** Deno; self-scan fails on a planted secret; health workflow passes manually and fails on a bad URL; function count asserted at 7.

**Phase 1 — Auth and profiles**
Supabase Auth, session lifecycle, `profiles`, protected routes.
*Acceptance:* sign-in/out; expired/forged token rejected; `dist/` contains no service-role string; profile edit persists.

**Phase 2 — Tenancy, roles, RLS**
`organisations` (personal org on signup), `organisation_members`, roles, RLS in the creating migration, `app.is_member()`, `app.role_rank()`, pgTAP matrix.
*Acceptance:* pgTAP matrix green for every table × role × tenant; CI asserts no table/view lacks RLS; cross-tenant read returns zero; role matrix enforced and tested.

**Phase 3 — Projects, repositories, GitHub App**
Projects, repositories, install flow with signed `state`, `github-webhook` with HMAC + enqueue, repo assignment.
*Acceptance:* install → bind → assign end-to-end with mocked GitHub; webhook < 50 ms CPU; uninstall stops ingest; App permissions verified against the manifest in a test.

**Phase 4 — Action + scanner framework** *(parallel to 1–3)*
Action skeleton, `ingest-token` with full §9.3 validation, Gitleaks + Semgrep adapters, shared schema, redaction, batching.
*Acceptance:* golden fixtures normalise; redaction fuzz passes; exits 1 on a planted secret; batch splitting correct at 250 / 251 / 1,000; every OIDC negative case returns 401.

**Phase 5 — Ingestion, dedup, lifecycle**
`ingest-scan`, validation, secret guard, `app.ingest_scan_batch`, batch reconciliation, severity mapping, Storage + `scan_artifacts`.
*Acceptance:* end-to-end from the real action into the local stack; idempotent retry; `409` on conflict; **CPU test green at 250**; **missing batch → `partial` → no auto-close**; guard rejects with 422 + audit; `546/504` classified retryable.

**Phase 6 — Vulnerability management UI**
Triage via PostgREST, filters, detail drawer, `transition_finding` RPC with audit, bulk actions.
*Acceptance:* filters by severity/scanner/status/`fixable`; status change writes event + audit; non-member denied (pgTAP); virtualised at 100k rows; Playwright covers triage.

**Phase 7 — Policies and CI gates**
Policy DSL, shared evaluator, conformance vectors, editor, `publish_policy`, verdict history, SARIF.
*Acceptance:* vectors pass from the action; blocking fails a real workflow; advisory never blocks; missing bundle forces advisory (tested).

**Phase 8 — Dashboards, reporting, audit**
Indexed SQL views, trends, severity mix, client-side CSV, audit viewer.
*Acceptance:* aggregates correct against seeded data; export respects RLS; audit log immutable and admin-only; dashboard p95 < 300 ms.

**Phase 9 — AI assistant**
KB, adapter, cache, allowlist context, sanitiser, drafts, budgets — **no service role**.
*Acceptance:* disabled ⇒ everything else passes; context emits no repo/org/secret fields; cache hit rate demonstrated; output sanitised; drafts require approval; `ai-assist` imports no `supabaseAdmin` (CI grep).

**Phase 10 — Queues, retention, hardening, deploy**
`queue-worker`, demand-gated cron, retention sweep, rate limits, CSP, threat model, runbook, deploy.
*Acceptance:* empty queue ⇒ zero worker invocations (measured); **two concurrent `app.tick_queue()` calls issue exactly one POST** (concurrency test, not inspection); a `pending` row older than the grace window is classified `timed_out` and retried; a worker killed mid-batch before deleting re-delivers at 180 s and the handler no-ops through `app.task_claims`; the worker writes no `queue_dispatch` column except `worker_lease_until` (CI grep); the four assertions in §12.4 return zero rows on a healthy stack and rows on a seeded fault; retry and archive verified; sweep deletes objects via `storage.remove()` and is re-runnable; threat model documented; zero high/critical on our own repo; runbook reproducible.

Phase 10 is sequenced after 5 deliberately: the queue only has real work once ingest exists, and its cost properties need measured data rather than assumptions.

---

## 19. Technology choices

| Choice | Why | Limitation |
|---|---|---|
| **Supabase Edge Functions** | No servers; no 50 s cold start for CI/webhooks; TypeScript end-to-end; generous Free invocations | **2 s CPU ceiling money cannot raise**; no resident workers; no native binaries; 256 MB |
| **Postgres + RLS as primary** | One service for data, auth, enforcement; native `auth.uid()`; testable with pgTAP | A single policy mistake is a tenant leak; the CI assertion and matrix are non-negotiable |
| **PostgREST + RPC over a custom API** | No invocation for ordinary reads; far less code | Logic spreads into SQL; `SECURITY DEFINER` discipline becomes critical |
| **Supabase Queues (pgmq)** | Enqueue atomically with the data write; archivable; no extra service | Pull-based with no consumer — cron dispatch sets the latency floor and you own the cost gate |
| **Netlify** | Free static hosting, SPA fallback, previews, header control | Static only; Netlify Functions explicitly out of scope |
| **Single TS policy evaluator** | Eliminates cross-language drift | Must stay portable to bundle for Node and Deno |
| **`app` schema for helpers** | Not API-exposed; prevents probing `is_member` and hides private tables | One more schema to reason about in migrations |

---

## 20. Final consistency audit (your item 5)

### 20.1 Conflicting statements — found and fixed

| Location | Conflict | Resolution |
|---|---|---|
| §8 policies vs §7 helper | `app.is_member()` vs `public.app_is_member()` | Single `app.is_member` (§7.3) |
| §2 vs §6 | Service role "4 functions" vs a list of 4 that omitted `assistant` yet required it | **5 allowlisted**, `ai-assist` explicitly excluded with a defined alternative (§8) |
| §2 vs §6 | `invite` vs `membership` naming; 7 vs 8 functions | Seven canonical names (§2.1) |
| §3/§4/§10 | "250 per scanner" and "250 per request" both present | 250 **total** per request; flat `findings[]` (§4) |
| §7 vs platform | "Storage 30-day lifecycle" — not a real feature | Ledger + `storage.remove()` sweep (§7.6) |
| §12 vs §14 | "86,400/day at 30 s" | 2,880/day; idle cost zero (§12.1, §16) |
| §2 vs §10.3 | "Finding CRUD" implied browser writes | Reads via PostgREST, **writes via RPC** (§2.2, §7.5) |
| §14 vs §10.3 | AI pre-warm via `waitUntil` on ingest | Moved to `queue-worker` (§14) |
| §13 vs §2 | Admin health check as a function vs cron-only `admin-maintenance` | Manual check is `workflow_dispatch`; `admin-maintenance` is cron-only (§2.2) |

### 20.2 Unsupported assumptions — removed

| Assumption | Reality | Replacement |
|---|---|---|
| Storage lifecycle rules | Do not exist | Scheduled sweep (§7.6) |
| CLI bundles imports from a repo-root `shared/` | Not reliable | Canonical `_shared/` inside the functions root (§7.2) |
| Cron invocation arithmetic | Was off by 30× | Recomputed (§12.4) |
| `auth.uid()` available on a raw pooled connection | Only via PostgREST/GoTrue | All browser traffic goes through PostgREST (§7.5) |
| Realtime for live scan status | Free-tier connection limits; unnecessary | 15 s polling (§6) |
| JWKS cache survives reliably | Best-effort per isolate | Cold path re-fetches; correctness does not depend on the cache (§9.3) |

### 20.3 Features exceeding MVP — deferred

| Feature | Decision |
|---|---|
| Materialised views | Start with indexed views; promote only if p95 > 300 ms |
| PDF security reports | Out — needs native binaries or a paid third party |
| Supabase Realtime | Deferred |
| Cross-tool finding **merging** | Deferred; `correlation_key` grouping only |
| Admin queue dashboard | Documented SQL queries suffice for MVP (§12.3) |
| Bulk triage actions | After single-finding transitions work |
| ZAP / Prowler / Syft / zizmor / OSV integration | Post-MVP; the adapter and `InputSelector` contract accommodate them (§10.2) |
| Scan profiles (live target / cloud creds) | Modelled, unimplemented |
| Orphan-object sweep | Weekly, Phase 10; not a launch requirement |

### 20.4 Missing security controls — added

- OIDC validation of repository **and owner IDs**, workflow identity, branch/event restrictions, replay (§9.3) — previously validated only issuer/audience/expiry.
- Explicit ban on `USING (true)`, plus view `security_invoker` and a CI assertion covering views (§7.7).
- Service-role import allowlist enforced by CI, with `ai-assist` named as forbidden (§8).
- `app` schema for sensitive tables so they are not reachable via PostgREST (§7.3).
- Constant-time HMAC compare, 300 s timestamp window, delivery-id dedupe (§9.4).
- Read-only `health()` with `security invoker` and `revoke all from public` (§13.3).
- Rate-limit RPC on expensive paths, since isolates share no memory (§7).
- Preview deploys bound to non-production Supabase (§5.2, risk 17).

### 20.5 Revision 3.2 queue consistency sweep

| Check | Result |
|---|---|
| `requested_at` | **Absent.** Removed from §1, §12.2 and §12.4; it was never a column. Verified by grep |
| `last_invoked_at` | **Absent.** Removed from §12.4 and §17 risk 7. `last_attempt_at` is the only timestamp for a dispatch attempt |
| `queue_dispatch` columns | §7.4, §12.1.0, the SQL, the assertions and `AGENTS.md` list the same seven columns |
| Worker writes to `queue_dispatch` | Exactly one column, `worker_lease_until` (§12.2 step 8, `AGENTS.md` §7) |
| Producers write to `queue_dispatch` | None. `app.ingest_scan_batch()` only `pgmq.send()`s; `github-webhook` only enqueues (§9.4) |
| Dispatch gating | One statement, four gates, in §12.1 and §12.1.1 only; no second description of the gate anywhere |
| Visibility timeout | **180 s** in §12.1.3, §12.1.4, §12.2 and §17 risk 20. The only remaining `60 s` text is the historical note in §0 |
| Worker lease | **120 s**, refreshed at 45 s, in §12.1.4, §12.2 and `AGENTS.md`; described as pacing, never as the duplicate-processing control |
| Wall budget | 90 s budget / 75 s stop-reading / 150 s Free hard limit — consistent in §3, §12.2 and risk 23 |
| Dispatch timeout | 5 s `pg_net` reachability timeout, distinct from the 90 s job budget, stated once in §12.1.1 and once in §12.2 |
| Cost model | §12.4 and §16 agree: demand-gated, ~9,400/month, retries ≤ ~6/hour per chain, acknowledgement-only invocations bounded by the VT window |
| Retry counts | 5 attempts per message (`read_ct`), 8 consecutive dispatch failures → `halted`, backoff 30 s → 10 min — identical in §12.1.0, §12.1.1, §12.4 and §17 |
| No new service | No vendor, no paid tier, no additional function, no runtime change |

### 20.6 Revision 3.1 consistency sweep

| Check | Result |
|---|---|
| `SUPABASE_ANON_KEY` appears nowhere | Verified — renamed to `SUPABASE_PUBLISHABLE_KEY` in §5.2, §13.2, §13.4 and §21; `VITE_SUPABASE_PUBLISHABLE_KEY` in the frontend env table |
| No `Authorization: Bearer` carrying a publishable key | Verified — the only `Bearer` usages are the scoped ingest JWT and, inside functions, the platform JWT. Health check sends `apikey` only |
| Service-role allowlist identical in doc and `AGENTS.md` | Verified — the same five names, in the same order, stated as "five of the seven" in both |
| Dispatch described consistently | `queue_dispatch` columns in §7.4 match §12.1; producers no longer set a flag (§1, §12.1) |
| `pg_net` fallback does not create a new service | Verified — the backstop reuses GitHub Actions, already present for §13 |
| No new infrastructure introduced | Verified — no new vendor, no paid tier, no new runtime |
| Retry/cost model preserved | Depth-gated dispatch means an empty queue still costs zero invocations; backoff adds no invocations (§12.1, §16) |

### 20.7 Remaining internal consistency checks

Cross-references (function names, table names, batch cap, retention period, invocation numbers) were checked to appear identically in §2, §4, §7, §12, §13, §16 and §18. The three release blockers are stated once (§15) and referenced from §17 rather than restated.

---

## 21. Decisions requiring approval

Items 1–12 carry over from Revision 3.1 unchanged. **Items 13–16 are new in Revision 3.2** and arise directly from this pass.

1. **Batch cap = 250 findings per request, total** across scanners (§4). Confirm.
2. **Five functions may use the service role**; `ai-assist` may not (§8). Confirm.
3. **`app` schema** for helpers and private tables, unexposed via PostgREST (§7.3). Confirm.
4. **RLS-as-primary posture** plus the CI assertion that no table or view lacks RLS (§7.7). This is the security consequence of the confirmed stack and needs explicit acknowledgement.
5. **Raw envelopes stored at all?** Recommended 30 days with the sweep (§7.6). The minimal-data alternative is to store none and rely on structured logs — cheaper, less to leak, harder to debug. Your call.
6. **Daily health workflow secrets**: add `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` to GitHub repo secrets (§13.4). Publishable, so low risk — but stored as secrets for rotation without a commit.
6a. **Dispatch backstop**: adopt `queue-backstop.yml` (hourly GitHub Actions call to `queue-worker`, ≤ 24 invocations/day) as the documented degraded path for a `pg_net` failure (§12.5). It reuses existing infrastructure, but it is one more workflow to maintain — the alternative is alert-only, with no automatic recovery.
7. **`environment: db-health` with required reviewers** for manual runs — or leave it open to any write-access user.
8. **Create `.github/workflows/db-health.yml` and `public.health()` now** (Phase 0), or hold both until implementation begins. Neither is application code; both are small and independently useful.
9. **Supabase Pro (~$25/mo)** — the only guaranteed fix for pausing (§13.5). Needs approval as the sole recurring cost.
10. **AI provider** — still deferred behind the adapter. No free-tier vendor is a sound long-term commitment.
11. **No PDF reports** in the MVP (§20.3).
12. **Monorepo layout** with the action published as a separate public repo for SHA-pinned versioning.
13. **In-flight gate semantics.** `pending` blocks dispatch, and only reconciliation clears it. The consequence is deliberate: if reconciliation breaks, the queue **stalls visibly** (assertions fire, depth stays non-zero) instead of duplicating work invisibly. Confirm you prefer visible stall over silent duplication.
14. **The worker acknowledges before it processes** (`202` + `EdgeRuntime.waitUntil()`, with a guarded synchronous fallback), so `pending` lives for milliseconds and the 5 s `pg_net` timeout measures reachability rather than job duration (§12.2). The alternative — always respond only when finished — forces the `pg_net` timeout up to ≥ 90 s and the reconciliation grace window with it, and makes every normal batch look like a timeout.
15. **`app.task_claims`** — one new private table for duplicate-processing prevention (§7.4, §12.2), pruned after 7 days. It replaces "handlers happen to be idempotent" with an explicit, testable claim.
16. **`halted` requires a human.** Eight consecutive dispatch failures, or any 4xx from the worker, stop automatic retry and raise an audit entry; `app.reset_dispatch()` clears it (§12.1.0). The alternative is retrying indefinitely and relying on the depth alarm.

---

## 22. Summary

Revision 3.2 repairs the queue. The architecture is unchanged — the same seven functions, the same five service-role allowlist, the same 250-finding cap, the same single vendor. What changed:

- **Duplicate dispatch is now structurally impossible**, not unlikely. A `pending` state is written before the POST, and the claim is a row-locked `UPDATE` whose predicate is re-checked after the lock, so overlapping cron ticks cannot both fire. The failure mode inverts: a broken reconciliation stalls the queue loudly instead of doubling it quietly.
- **A worker that dies before writing its lease is recovered by reconciliation**, not by the lease — which is the point, since a lease cannot cover the interval before the worker's first write.
- **The visibility timeout is now longer than any invocation it protects** (180 s VT against a 90 s budget and a 150 s hard limit). A message cannot be delivered to a second consumer while its first consumer is still allowed to run, and duplicate *processing* is prevented by `app.task_claims` plus idempotent keys rather than by the lease.
- **The queue vocabulary is one vocabulary.** `requested_at` and `last_invoked_at` are gone because they never existed; the worker writes exactly one column; every column named anywhere in the document appears in §7.4 and §12.1.0.
- **The health check separates transport failure from HTTP failure**, so a paused project, a blocked egress route and a revoked key no longer look the same in a red run.

Nothing has been implemented. No application code, migrations, packages, connections or deployments were created; `AGENTS.md` was updated to state the queue rules in the same terms as §12.

**Files changed this revision:** `docs/architecture-review.md` (Revision 3.2, revised in place from 3.1) and `AGENTS.md` (queue dispatch, visibility timeout and worker-write rules).

**Correction to the previous revision's own bookkeeping:** Revision 3 was overwritten in place by 3.1 and is **not** archived — it is unrecoverable. Revision 3.1 is not archived either, since 3.2 supersedes it in place. The archive therefore holds Rev 1 and Rev 2 only. If you want a Revision 3.2 snapshot before implementation begins, say so and it will be copied to `docs/archive/architecture-review-v3.2.md` first.
