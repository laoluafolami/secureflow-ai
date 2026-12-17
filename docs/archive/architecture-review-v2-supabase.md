# SecureFlow AI — Architecture Review (Revision 2)

> **Status: proposal, awaiting approval.** No application code, migrations, packages, Netlify or Supabase connections have been made.
>
> **Supersedes** `docs/archive/architecture-review-v1-fastapi.md` (the Python/FastAPI + Render revision).
>
> **Confirmed hosting decision (binding):** Netlify (frontend) · Supabase (Edge Functions, Postgres, Auth, RLS, Queues).

---

## 0. What changed, and what the change costs

| Area | v1 (FastAPI) | v2 (confirmed) | Consequence |
|---|---|---|---|
| Backend runtime | Python 3.12 + FastAPI on Render free web service | TypeScript on Deno, Supabase Edge Functions | **2 s CPU ceiling per invocation** — the dominant new constraint (§3) |
| Language count | 3 (TS, Python, Bash) | 2 (TypeScript everywhere, SQL) | Policy engine exists **once**, in TS → the TS/Python drift risk disappears entirely |
| Data access | All reads/writes through FastAPI | PostgREST + RLS for row-level data; Edge Functions and `SECURITY DEFINER` RPCs for privileged logic | **RLS becomes a primary control, not a secondary one** — biggest new security risk (§8.3) |
| Background work | In-process worker + Postgres advisory lock | Supabase Queues (pgmq) + `pg_cron` → worker Edge Function | No resident process possible; latency floor ≈ cron granularity (§4) |
| Cold starts | ~50 s after 15 min idle (Render free) | ~100–500 ms | **Ingest and webhook paths get materially better** |
| Auth-to-DB identity | Manual GUC (`app.current_user_id()`) | Native Postgres `auth.uid()` from JWT claims | Simplification; v1's GUC workaround is deleted |
| Testing | pytest + testcontainers | Deno test + pgTAP + Vitest + Playwright | No pytest/Alembic; `supabase start` is the integration substrate |
| Cost | Cloudflare Pages + Render + Supabase → Supabase Pro was first paid item | Netlify free + Supabase free | **One dependency removed; same first paid cost (~$25/mo Supabase Pro)** |

Two things genuinely improved: the ingest path no longer depends on a sleeping server, and the policy evaluator can no longer diverge between two languages. One thing got meaningfully harder: everything now lives under a hard per-invocation CPU budget, so the architecture has to be **thin function, fat database**.

---

## 1. Architecture overview and trust zones

Trust zones are unchanged from v1 — only zone C's implementation moved.

| Zone | Contents | Posture |
|---|---|---|
| **A. Customer environment** | Repo, runner, secrets, `GITHUB_TOKEN` | No customer secret may cross into B |
| **B. Public scan action** | `secureflow-ai/scan-action` (TS, SHA-pinned) | Supply-chain boundary; no long-lived platform credentials |
| **C. Ingest edge** | Supabase Edge Functions: `ingest`, `github-webhook`, `oidc-exchange` | Internet-facing, attacker-influenceable input; **hard CPU/memory ceiling** |
| **D. Control plane** | Edge Functions + Postgres `SECURITY DEFINER` functions | Trusted; holds the service-role key |
| **E. Data plane** | Supabase Postgres + RLS | **Primary** authorisation layer for browser traffic |
| **F. AI provider** | External LLM API | Optional, swappable, out of the critical path |

### 1.1 Data flow

```
Customer repo ──► GitHub Actions runner
                    │ 1. gitleaks / semgrep / trivy / checkov  (local; no source upload)
                    │ 2. normalise → canonical FindingRecord (shared TS types)
                    │ 3. redact + assert-no-secrets
                    │ 4. evaluate policy locally → exit 0/1/2
                    │ 5. upload SARIF to GitHub code scanning
                    └─ 6. OIDC exchange → POST batches ──► Edge Function `ingest`

Edge Function `ingest`  (CPU budget: ~600 ms target, 2 s hard ceiling)
    verify JWT → check project/repo binding → schema-validate batch
    → secret guard → single RPC call (fingerprint + upsert + occurrences)
    → pgmq.send(post_ingest) → 202

pg_cron (every 30 s) ──pg_net──► worker Edge Function ──► pgmq.read batch
    → AI pre-warm, trend refresh, notifications, retention

Browser (Netlify SPA) ──► supabase-js ──┬─► PostgREST (RLS enforced, JWT = auth.uid())
                                        ├─► RPC (SECURITY DEFINER, invariant-bearing writes)
                                        └─► Edge Function (privileged / third-party calls)
```

The invariant from AGENTS.md §4 survives intact: **the platform is not in the scanning or gating path.** Scanning and the pass/fail verdict happen in the customer's runner.

---

## 2. Component → Supabase primitive mapping

Deliberately few functions. Free plan allows 100; we target **seven**, because each function is a deployment unit and an invocation cost.

| # | Edge Function | Responsibility | Max CPU risk |
|---|---|---|---|
| 1 | `ingest` | Auth, validate batch, secret guard, RPC ingest, enqueue | **High** — the one to watch |
| 2 | `oidc-exchange` | Verify GitHub OIDC JWT, mint scoped 15-min token | Low (RSA verify) |
| 3 | `github-webhook` | HMAC verify, enqueue event, return 200 fast | Low |
| 4 | `worker` | Drain pgmq: AI pre-warm, notifications, aggregation refresh | Medium |
| 5 | `assistant` | AI completion + cache + sanitise | Low CPU, I/O bound |
| 6 | `invite` / `membership` | Privileged org ops needing service role (Auth invites) | Low |
| 7 | `admin-maintenance` | Retention sweep, backfills, manual repair | Medium |

Everything else is **not** a function:

| Concern | Where it lives | Why not an Edge Function |
|---|---|---|
| Finding CRUD, triage list, filters, pagination | PostgREST + RLS | An extra function adds ~200–400 ms and burns an invocation for work PostgREST does natively |
| Status transitions (`open → accepted/ignored`) | `SECURITY DEFINER` RPC | Must write `finding_events` + audit in the same transaction; cannot be forged |
| Dashboard aggregates, severity mix, trends | SQL views / materialised views refreshed by cron | Aggregating 100k rows in Deno would blow the CPU budget and 256 MB memory |
| CSV export | Postgres function returning `text`, or paginated client-side | Whole-org export in a function risks memory limit |
| Rate limiting | Postgres token-bucket RPC | No shared memory between isolates |
| Retention / scheduling | `pg_cron` (+ `pg_net` to trigger `worker`) | A function cannot schedule itself |
| Fingerprint computation | Postgres generated column / function | Pure CPU; Postgres does it cheaper in bulk |
| Bulk upsert | One RPC per batch | 250 round-trips from Deno → 250 invocations' worth of latency |

**Rule to adopt:** *a new Edge Function requires justification; the default answer for a new endpoint is a PostgREST resource or an RPC.*

---

## 3. Can the backend actually run within Edge Function limits?

This is the review you asked for. Verified limits (Supabase docs, Nov 2026):

| Limit | Value | Plan-dependent? |
|---|---|---|
| **CPU time per isolate** | **2 s** | **No** — identical on Free, Pro, Team |
| Wall clock (worker lifetime) | 150 s Free / 400 s Pro | Yes |
| Request idle timeout → 504 | 150 s | No |
| Memory | 256 MB | No |
| Bundle size | 20 MB (CLI/local) / 5 MB (server-side) | No |
| Functions per project | 100 Free / 1,000 Pro | Yes |
| Invocations included | 500,000 Free / 2 M Pro, then $2/M | Yes |
| Secrets | 100 per project, 48 KiB each | No |
| Nested function-to-function calls | 30 per trace / 60 s window | No |
| Blocked outbound ports | 25, 587 | No |

The CPU ceiling is the binding constraint, and it does **not** go away if you pay. A design that needs 4 s of CPU is unshippable at any tier; it must be restructured. That reframes the whole review: the question is not "does this fit in a function?" but "does this fit in **2 seconds of CPU**?"

### 3.1 Feasibility verdict per capability

| Capability | Verdict | Reasoning / required change |
|---|---|---|
| Verify Supabase JWT | ✅ Fits | ~5–20 ms (cached JWKS) |
| Verify GitHub OIDC JWT | ✅ Fits | RSA verify ~10–30 ms + one DB lookup; cache JWKS in module scope across isolates (best-effort only) |
| HMAC webhook verification | ✅ Fits | Few ms; must use constant-time compare |
| Schema validation, 250 findings | ⚠️ Fits with care | Zod is the CPU hog here. Benchmark it; hand-rolled validators if >300 ms |
| **Secret/entropy guard** | ⚠️ **Fits only with restructuring** | Entropy maths over every string field is the most expensive thing in the pipeline. Restrict to allowlisted fields, cheap regex prefilter before entropy, cap string length before hashing |
| Fingerprinting | ❌ **Move to Postgres** | Pure CPU, per-finding. A generated column / SQL function is free and atomic |
| Bulk upsert 250 findings | ❌ **Move to one RPC** | One round-trip, one transaction; do not loop inserts from Deno |
| Ingest 1,000 findings in one request | ❌ **Rejected** | Would breach 2 s CPU and risk 256 MB. **Batch it: 250 max per request** |
| Webhook → enqueue → 200 | ✅ Fits, ideal | Extract minimal fields, `pgmq.send`, return. Do not process inline |
| Queue drain | ✅ Fits | Documented pattern; read 5–10 messages, process, delete; failures stay on the queue |
| Post-process fan-out (AI pre-warm) | ✅ Fits | I/O bound; `EdgeRuntime.waitUntil` for opportunistic fast path |
| AI completion (non-streaming) | ✅ Fits | I/O bound, not CPU. Wall clock 150 s Free is generous; impose a 20–30 s timeout anyway |
| AI streaming | ⚠️ Fits | Needs streaming response handling; still subject to 150 s idle timeout |
| Rate limiting | ⚠️ Needs Postgres | No shared state between isolates — a module-scope counter is a lie |
| Retention sweep | ❌ **pg_cron + SQL** | Deleting 30-day-old rows should never be a function |
| Trend/aggregate recompute | ❌ **pg_cron + materialised views** | Correct tool, and it keeps the dashboard read path off functions entirely |
| Full-org CSV/report generation | ❌ Move to Postgres or client | Memory risk at 256 MB |
| PDF report generation | ❌ **Deferred / out of MVP** | Native binaries unavailable; CPU-heavy; would need a paid third party — not justified |
| Long-running worker / daemon | ❌ **Impossible** | No resident process. This is the single biggest structural change from v1 |
| Raw TCP to Postgres from Deno | ❌ Do not rely on it | Use PostgREST/RPC via `supabase-js`. Not a supported connection path |
| Outbound SMTP | ❌ Blocked | Ports 25/587 blocked; use Supabase Auth email or an HTTPS email API |
| Function calling a function in a chain | ⚠️ Limited | 30 nested calls / 60 s — avoid chains; call SQL directly instead |
| Local scanner execution | ❌ Irrelevant / forbidden | Scanners must run in the customer's runner (AGENTS.md §4) — and Deno cannot run arbitrary binaries anyway. The constraint and the architecture agree |

### 3.2 The ingest CPU budget, concretely

Target **≤ 600 ms CPU** per batch of 250 findings, leaving 3× headroom:

| Step | Budget | Notes |
|---|---|---|
| JWT verify (cached JWKS) | 10 ms | Cache survives across requests in a warm isolate; cold path re-fetches |
| JSON parse (~150–300 KB) | 5–15 ms | Fast |
| Validation, 250 findings | **150–250 ms** | Largest avoidable cost. Benchmark Zod; consider decluttering |
| Secret guard, 250 findings | **150–250 ms** | Regex prefilter, then entropy only on candidates |
| RPC call (fingerprint + upsert) | 20 ms CPU | Rest is DB time, not CPU |
| Audit + `pgmq.send` | 10 ms | |
| **Total** | **~350–550 ms** | Fits with headroom |

If a batch of 250 exceeds ~1.2 s CPU in measurement, the response is to **reduce the batch size**, not to raise limits (which cannot be raised). Make batch size a server-advertised value: the action asks `GET /ingest?limit=…` or reads a constant, so tuning never requires an action release.

**Batch completeness is a correctness requirement, not an optimisation.** A scan is only `complete` for a scanner when **all expected batches arrive**. The action sends `batch_index` / `batch_count`; the server marks the scan `partial` if any batch is missing after a timeout. Without this, the auto-close rule (§10.4) would silently close findings whose evidence was lost in a dropped batch. This is the most important new failure mode introduced by batching.

### 3.3 Error semantics the action must handle

- `546 WORKER_RESOURCE_LIMIT` — CPU or memory exceeded. **Retryable/transient**: back off and retry the batch, then degrade to `partial`, never treat as validation failure.
- `504 Gateway Timeout` — idle timeout. Retry with backoff.
- `429` — rate limited (our own RPC limiter). Back off.
- `422` — validation or secret-guard rejection. **Not retryable**; fail the job loudly with the field path.

Conflating 546 with 422 would make the gate lie about scan integrity.

---

## 4. Deployment architecture

```
Netlify (free)                          Supabase (free → Pro when it must)
┌──────────────────────────┐            ┌─────────────────────────────────────────┐
│ React + Vite SPA         │            │ Auth (GoTrue)      ← sessions, OAuth    │
│ static build, CDN        │  supabase  │ PostgREST          ← RLS-enforced reads │
│ SPA fallback redirect    │ ─────────► │ Postgres           ← data + RPCs        │
│ CSP + security headers   │  -js       │ Edge Functions  ×7 ← privileged paths   │
└──────────────────────────┘            │ pgmq (Queues)      ← async jobs         │
                                        │ pg_cron + pg_net   ← schedule + dispatch│
GitHub Actions (customer)               │ Storage            ← raw envelopes (30d) │
  scan-action ──OIDC──► ingest ─────────┴─► Storage, pgmq                          │
                                        └─────────────────────────────────────────┘
```

No container platform, no Redis, no message broker, no object store beyond Supabase Storage, no second host. That satisfies "do not introduce another paid hosting provider" — and note the architectural win: **the backend no longer sleeps**, so the worst weakness of the v1 plan (50 s Render cold start) is simply gone.

### 4.1 Netlify configuration (to be added in Phase 0)

Repo-root `netlify.toml` — this is the SPA routing config you asked for:

```toml
[build]
  base    = "frontend"
  command = "npm run build"
  publish = "dist"

[build.environment]
  NODE_VERSION = "22"

# SPA fallback: every unmatched path serves the app shell.
# Netlify serves real files first, so /assets/*.js is unaffected.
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

Notes: `style-src 'unsafe-inline'` is required by Radix/portal-injected styles — it is the one concession, and it is style-only. `connect-src` must list the Supabase origin or every request is blocked; substitute the project ref at Phase 0. Netlify deploy previews per PR come free and are useful for review, but **must not** point at production Supabase — use a preview branch/project (`VITE_SUPABASE_URL` from non-production context).

### 4.2 Environment separation

- **Frontend (Netlify env):** only `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. Both are public by design. A CI check greps the built `dist/` for `service_role` and fails the build if present.
- **Edge Functions (Supabase secrets):** `SUPABASE_SERVICE_ROLE_KEY`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_WEBHOOK_SECRET`, `AI_API_KEY`, `INGEST_JWT_SECRET`. Set via `supabase secrets set`, never in `supabase/config.toml`.
- `.env.example` lists names only.

---

## 5. Frontend (Netlify)

Unchanged in structure from v1 — React 18, TypeScript, Vite, TanStack Query, React Router, Zod, Tailwind + Radix, react-hook-form.

```
frontend/src/
  app/            router.tsx providers.tsx queryClient.ts errorBoundary.tsx
  features/       auth/ organisations/ projects/ scans/ findings/ policies/
                  assistant/ audit/ dashboard/
  components/ui/  design-system primitives
  lib/            supabaseClient.ts (anon key only)  queries/  schemas/  formatters
  routes/
```

The one substantive change: the SPA now talks to PostgREST and RPCs **directly** with the user's JWT, rather than to a custom API. Consequences to design around:

- Every query is a typed `.from('findings').select(...)` call — keep them in `lib/queries/`, not inline in components, so RLS assumptions are auditable in one place.
- The client cannot be trusted even more than before: **there is no server-side endpoint to re-check** on a direct read. RLS *is* the check. Hence §8.3.
- TanStack Query keys are tenant-scoped: `['org', orgId, 'findings', filters]`. A stale cache after an org switch is a data-leak-shaped bug; clear the cache on `signOut`/org change.
- Supabase Realtime is tempting for live scan status; **defer it** (free-tier connection limits, and polling every 15 s is adequate).

---

## 6. Backend structure (Edge Functions + SQL)

```
supabase/
  config.toml
  migrations/            SQL only — tables, RLS, RPCs, triggers, extensions
  functions/
    _shared/             auth.ts  cors.ts  validate.ts  secretGuard.ts  ratelimit.ts
                         rateLimit.ts  errors.ts  log.ts  supabaseAdmin.ts
    ingest/index.ts
    oidc-exchange/index.ts
    github-webhook/index.ts
    worker/index.ts
    assistant/index.ts
    membership/index.ts
    admin-maintenance/index.ts
    */index.test.ts
  tests/
    rls/                 pgTAP: every table × role × tenant
    rpc/                 pgTAP: invariants (status transitions, fingerprints)
    fixtures/
shared/                  ← imported by BOTH action and functions
  types/finding.ts       canonical FindingRecord + envelope types
  schemas/envelope.ts    Zod schema (single source of truth)
  policy/evaluator.ts    pure, dependency-free policy evaluation
  policy/types.ts
conformance/             (policy, findings) → expected verdict vectors
action/                  the published GitHub Action (Node/TS)
```

`shared/` is the piece that makes the two-language problem disappear. Constraints on anything in `shared/`: **zero runtime imports**, no `node:`, no `Deno.`, portable TS only — it is bundled by `ncc` for the action and by the Supabase CLI for Deno. Enforce with a lint rule and a CI typecheck of both targets.

Import discipline in functions:

- `supabaseAdmin.ts` (service role) may be imported **only** by `ingest`, `worker`, `membership`, `admin-maintenance`. A CI grep enforces it.
- User-facing reads use the caller's JWT (`Authorization` header forwarded), never the service role, so RLS applies.
- CORS: one `_shared/cors.ts` with an origin allowlist (Netlify production domain + preview pattern). No `*`.

---

## 7. Database entities

Core entities are unchanged from v1 — the model was correct, independent of runtime. `jobs` is replaced by `pgmq` queues.

```
profiles(id → auth.users.id, display_name, avatar_url)
organisations(id, name, slug UNIQUE, is_personal, created_by, deleted_at)
organisation_members(org_id, user_id, role, status, PK(org_id,user_id))
    role ∈ owner|admin|security_manager|developer|viewer
github_installations(id, installation_id UNIQUE, account_login, account_type,
                     org_id, suspended_at, permissions jsonb)
projects(id, org_id, name, slug, UNIQUE(org_id,slug), archived_at)
repositories(id, project_id, github_repo_id UNIQUE, full_name UNIQUE,
             default_branch, private, archived, installation_id)
scans(id, org_id, project_id, repository_id, external_id, commit_sha, ref, event,
      status, batches_expected, batches_received, started_at, completed_at,
      action_version, UNIQUE(project_id, external_id))
scan_scanners(id, org_id, scan_id, scanner_id, tool_version, config_hash,
              status, finding_count, truncated, error_code)
findings(id, org_id, project_id, fingerprint, scanner_id, rule_id, category,
         severity, raw_severity, confidence, cvss, title, package jsonb,
         status, first_seen_scan_id, last_seen_scan_id, resolved_at,
         UNIQUE(project_id, fingerprint))
finding_occurrences(id, org_id, finding_id, scan_id, commit_sha, path,
                    start_line, end_line, message,
                    UNIQUE(finding_id, scan_id, path, start_line))
finding_events(id, org_id, finding_id, actor_type, actor_id, from_status, to_status, reason, at)
security_policies(id, org_id, project_id, version, mode, config jsonb, updated_by, active)
policy_evaluations(id, org_id, scan_id, policy_version, verdict, blocking_count, detail jsonb)
remediation_tasks(id, org_id, finding_id, status, source, model, content, created_by)
ingest_tokens(id, project_id, token_prefix, token_hash, revoked_at, last_used_at)
audit_logs(id, org_id, actor_type, actor_id, action, target_type, target_id,
           ip, user_agent, metadata jsonb, created_at)   -- append-only
rate_limits(key, window_start, count)                       -- token bucket
```

Additions specific to the Edge Function runtime: `scans.batches_expected` / `batches_received` (§3.2), and `rate_limits` (§8.5). Everything else is as approved in v1, including the `findings` / `finding_occurrences` split and the per-scanner status that makes auto-close safe.

Raw envelopes go to **Supabase Storage** (30-day lifecycle), not a table — cheaper, and keeps large JSON out of Postgres memory.

---

## 8. Database access patterns and security controls

This is where the hosting decision changed the security posture, so it gets the most detail.

### 8.1 The three access paths

| Path | Used by | Identity | RLS | Guard rails |
|---|---|---|---|---|
| **PostgREST** (`supabase-js` from browser) | Read-mostly: findings, scans, projects, policies, audit | User JWT → `auth.uid()` | **Enforced** | The only path the browser has |
| **RPC** (`SECURITY DEFINER` in `public`/`private`) | Invariant-bearing writes: status transitions, membership, ingest upsert, policy publish | User JWT *or* service role | Bypassed inside the function → **must self-check `auth.uid()`** | `search_path = ''` pinned; explicit `GRANT EXECUTE` per function; never `SECURITY INVOKER` for privileged work |
| **Edge Function with service role** | Cross-tenant/privileged: ingest, webhooks, AI, retention | Service role | Bypassed | Only 4 functions may import `supabaseAdmin` |

Note the trap this creates, which the architecture must design around: a `SECURITY DEFINER` function **runs with the definer's privileges and ignores RLS**. Every such function must take `org_id` and verify membership itself. A missed check there is a cross-tenant hole that RLS will not catch. Therefore: the pgTAP matrix tests **RPCs as well as tables**, calling each RPC as a non-member and asserting failure.

### 8.2 `auth.uid()` replaces v1's GUC workaround

Because PostgREST/GoTrue set JWT claims on the connection, RLS policies use the native form:

```sql
create policy findings_select on public.findings
for select to authenticated
using (app.is_member(org_id, 'viewer'));

create function public.app_is_member(p_org uuid, p_min text default 'viewer')
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.organisation_members m
    where m.org_id = p_org
      and m.user_id = (select auth.uid())
      and m.status = 'active'
      and app.role_rank(m.role) >= app.role_rank(p_min)
  );
$$;
```

Wrapping `auth.uid()` in a subselect lets Postgres treat it as an InitPlan and evaluate it once per query rather than once per row — this is a well-known PostgREST performance rule, and it matters on a findings table with 100k rows.

### 8.3 RLS is now primary — and that changes the testing bar

In v1, FastAPI was the primary gate and RLS a safety net. Now the browser talks straight to PostgREST, so **RLS is the only thing between tenant A and tenant B's findings on most read paths.** Unavoidable given the confirmed stack, but it raises the requirements:

1. **Every table gets `enable row level security` in the same migration that creates it** — not a follow-up.
2. **CI assertion** that no table in `public` has `relrowsecurity = false`, and that every table has ≥1 policy. A single query over `pg_class` + `pg_policies`; fails the build.
3. **`USING (true)` is banned** except an explicit allowlist of genuinely public reference tables (e.g. a rule-knowledge table), which the same test enumerates.
4. **Views are the sneaky leak.** A view over a tenant table is, by default, executed with the *view owner's* rights in older Postgres, and `security_invoker` may be off. Every view gets `with (security_invoker = on)`, and the CI check covers views too.
5. **Sensitive tables live in a `private` schema** not exposed by PostgREST: `ingest_tokens`, `rate_limits`, anything holding hashes or keys.
6. **pgTAP cross-tenant matrix** is a release blocker (§12).

Write posture (unchanged in intent from v1):

| Table | Browser role | Writes only via |
|---|---|---|
| `scans`, `scan_scanners`, `finding_occurrences`, `policy_evaluations` | SELECT | ingest RPC |
| `findings` | SELECT | `transition_finding()` RPC (checks `developer`+, writes `finding_events` + audit) |
| `organisations`, `organisation_members`, `projects`, `repositories` | SELECT + limited write (`admin`+) | RPC for membership changes |
| `security_policies` | SELECT | `publish_policy()` RPC (`security_manager`+) |
| `audit_logs` | SELECT (`admin`+) | inserts only from RPCs/triggers; no UPDATE/DELETE grants |
| `ingest_tokens`, `rate_limits` | **none** | `private` schema |

### 8.4 Service-role containment (explicit requirement 5)

- The key exists only in Edge Function secrets and never in a `VITE_` variable. CI greps the build output.
- Four functions may use it, each with an explicit comment header stating why.
- Service-role queries **must** filter by `org_id`/`project_id` explicitly — RLS will not do it for them. Code-review rule: no service-role query without a tenant predicate.
- Rotate on any suspicion; the key is a full bypass, not a scoped credential.

### 8.5 Other controls adapted to the runtime

- **Rate limiting**: Postgres token bucket via RPC (`check_rate_limit(key, limit, window)`), because isolates share no memory. Applied in `ingest` (per project), `assistant` (per org/day), and by a Postgres trigger on expensive RPCs.
- **Input validation**: Zod from `shared/schemas` — same schema as the action, so malformed input cannot pass one side and fail the other.
- **Secrets**: no SMTP (ports blocked); emailed invitations go through Supabase Auth's own mailer.
- **Audit log**: append-only; ingest rejections, policy edits, role changes, AI invocations recorded.
- **Headers/CSP**: set in `netlify.toml` (§4.1) — Netlify can't be relied on for anything dynamic, so headers are static there.
- **Dogfooding**: our own workflows run Gitleaks/Semgrep/Trivy/Checkov plus `zizmor`; branch protection requires the gate.
- **Deno permissions**: functions run with default network access — outbound allowlisting isn't available, so treat every `fetch` target as code-reviewed.

---

## 9. GitHub App, OIDC and webhooks

App permissions are **unchanged** — still deliberately minimal:

| Permission | Level | Why |
|---|---|---|
| Metadata | read | Mandatory for any GitHub App |
| Contents / Actions / Pull requests / Checks / Administration | **none** | Sources are checked out by the customer's `GITHUB_TOKEN`; PR comments are posted by the action |

Webhooks: `installation`, `installation_repositories`, `repository`. Still no `push` in v1.

**`github-webhook` function** must be the cheapest possible path — verify HMAC (constant-time), check the 300 s timestamp window and delivery-id replay cache, `pgmq.send('github_events', …)`, return `200`. Target < 50 ms CPU. Never process installation sync inline: `installation_repositories` can carry thousands of repos and would breach both CPU and wall clock.

**`oidc-exchange`**: verify the GitHub Actions JWT against `https://token.actions.githubusercontent.com/.well-known/jwks`, check `aud=secureflow-ingest`, `iss`, `exp`/`nbf`, `iat` ≤ 5 min, `repository` + `repository_owner` resolve to a linked non-suspended installation, reject replayed `jti`, then mint a 15-minute HS256 token scoped to `project_id` with `max_findings`/`max_bytes`. Cache the JWKS in module scope (warm isolates) with a TTL — a cold isolate costs one extra fetch.

Enqueue-then-process is now the architecture's default for *everything* asynchronous, because there is no resident worker to hold state.

---

## 10. Scanner integration, ingestion and deduplication

### 10.1 Where the adapters live (unchanged from v1, and now more clearly right)

Normalisers live in the **action** (TypeScript). Redaction must happen where raw output exists, before any network call. The backend holds no tool-specific parsing — only the shared schema and a scanner allowlist.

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

Adding ZAP/Syft/zizmor/OSV/Prowler = one folder + registry entry. ZAP and Prowler need a live target and cloud credentials respectively — keep the `InputSelector` abstraction so the registry isn't redesigned later.

### 10.2 Envelope, now batched

```
POST /functions/v1/ingest
Authorization: Bearer <15-min scoped ingest token>

{
  "schema_version": 1,
  "scan": { "external_id", "commit_sha", "ref", "event", "started_at",
            "completed_at", "action_version", "runner_os",
            "batches_expected": 4 },
  "batch": { "index": 0, "count": 4 },
  "scanners": [ { "scanner_id", "status": "complete|partial|failed",
                  "tool_version", "config_hash", "truncated",
                  "findings": [ …max 250… ] } ]
}
```

Gitleaks: `Secret` and `Match` are **never** serialised; `rule_id`, path, line, commit SHA, entropy *bucket*, `snippet_hash` only. Author emails dropped.

### 10.3 Validation pipeline

1. Transport auth → `project_id` from the token, never the body.
2. Limits: 2 MB, gzip only, JSON only.
3. Zod schema from `shared/` (same instance the action used to serialise).
4. Semantics: SHA regex, repo matches token, `external_id` uniqueness, scanner allowlist, batch index/count consistency, path safety (no absolute/`..`/NUL).
5. **Secret guard** (§10.5).
6. RPC `ingest_scan_batch(...)` — fingerprinting, upsert, occurrences, batch accounting, audit, `pgmq.send` — all in **one transaction**, so a half-written scan cannot exist.
7. `202 {scan_id}`. Duplicate `external_id` → `200` existing id. Same id, different content hash → `409`.
8. On final batch: mark scanner/scan complete, evaluate policy snapshot, enqueue post-processing.

### 10.4 Deduplication and lifecycle (unchanged logic)

```
fingerprint = sha256(scanner_id|category|rule_id|normalise_path(path)|identity_key)
identity_key = symbol ?? package("ecosystem:name") ?? enclosing_block ?? "file"
```
Computed in Postgres, not in Deno. Line numbers excluded so edits above a finding don't create new ones. Server recomputes rather than trusting the client.

Auto-close **only** when: scanner `status = complete` **and all batches received** **and** default branch **and** rule still active. The new batching condition is essential — a dropped batch must not read as "fixed".

Cross-tool correlation stays as a `correlation_key` for grouping, not merging.

Severity normalisation table is unchanged from v1 (Trivy by CVSS with vendor fallback, Semgrep by metadata not `ERROR`, Checkov passthrough, Gitleaks by rule-class heuristic), with `raw_severity` always preserved and `fixable` / `in_production_scope` derived for triage.

### 10.5 Secret guard

Server-side, independent of client redaction: prefix patterns, high-entropy runs (≥20 chars base64/hex), private keys, connection strings — over an **allowlisted set of fields**, with a cheap regex prefilter before entropy maths (the CPU constraint of §3.1 dictates this). On match: reject the batch `422`, return field path and rule name only (never the value), write `audit_logs`, and let the action surface a repair hint.

---

## 11. Policy engine and CI gate

**Simplified by the stack change**: one TypeScript evaluator, in `shared/policy/`, imported by the action *and* by the `worker` function. The v1 "TS vs Python conformance" risk is gone — that was the single biggest correctness risk in v1 and it no longer exists.

Evaluation stays **local in the action** (requirement: gate must survive platform outage). The action fetches a signed policy bundle at job start with a committed `.secureflow/policy.yml` fallback; if neither is available it runs **advisory**.

The conformance vectors in `conformance/` remain — now to pin evaluator behaviour across action versions and to catch accidental semantic changes in refactors, rather than to reconcile two implementations. Cheap, keep it.

Gate semantics unchanged: exit `0` pass / `1` policy failure / `2` scanner-runtime error; advisory never blocks; `scope: new_in_pr` compares against base-branch fingerprints and **forces advisory** if unavailable; SARIF always uploaded.

---

## 12. Testing strategy (rebuilt for this stack)

| Layer | What | Tooling |
|---|---|---|
| Static | Typecheck, lint, format across frontend / action / functions / shared | `tsc --noEmit`, `eslint`, `deno check`, `deno lint`, `deno fmt --check` |
| Unit (shared) | Fingerprint stability, severity mapping, policy evaluator | Vitest (Node) + `deno test` (both targets — proves `shared/` is portable) |
| Unit (action) | Normalisers against **checked-in golden JSON from real tool runs**, one fixture per finding shape | Vitest |
| Unit (functions) | Handlers with a mocked Supabase client; batch accounting; 546/504/422 classification | `deno test` |
| Security | **Redaction fuzz**: payloads containing known secret patterns must never appear in serialised output; ingest guard must reject | `fast-check` (property-based) on both sides |
| **CPU budget** | Measure real CPU for a 250-finding batch under `deno test --allow-all` with timing assertions | **Release blocker** — this is the limit that bites |
| **RLS + RPC** | pgTAP matrix: every table × every role × cross-tenant → zero rows; every `SECURITY DEFINER` RPC called as a non-member → denied; every table/view asserted to have RLS/`security_invoker` | pgTAP against `supabase start` |
| Integration | Ingest end-to-end into local stack, idempotent retry, 409, missing-batch → `partial` → **no auto-close** | `supabase start` + `deno test` |
| AuthN | OIDC: wrong `aud`, wrong repo, expired, replayed `jti`, unlinked project → 401/403; webhook bad HMAC → 401 | `deno test` |
| Contract | One Zod schema validated by action serializer tests **and** function deserialiser tests | `shared/` |
| E2E | Signup → personal org → connect GitHub (mocked) → project → triage → policy edit | Playwright against Netlify preview build |
| Live gate | Nightly: action against a fixture repo; assert exit codes 0/1/2 and a valid landed envelope | GitHub Actions |

CI runs everything against a local Supabase stack (`supabase start`), so no hosted connector is needed to test — which respects the "do not connect Netlify or Supabase" restriction until you approve it.

**Release blockers** (must be green before any tenant-facing feature ships): the pgTAP RLS/RPC matrix, the redaction fuzz suite, and the CPU budget test.

---

## 13. AI assistant

Principles unchanged; placement simplified. `assistant` Edge Function:

- **Provider-agnostic adapter** (`AIProvider.complete(messages, maxTokens, timeout)`, one OpenAI-compatible implementation). Provider chosen by env var.
- **Curated knowledge base first** (~200 hand-written rule explanations, served free and instantly); LLM only for unknown rules.
- **No source code to the LLM in the MVP.** Context allowlist: `rule_id`, category, language, file basename, truncated message, `package@version`, severity. Never org/repo names, authors, secrets, or file contents. (The App also has no contents permission, so this is enforced by capability as well as policy.)
- **Cache** keyed by `sha256(rule_id|tool_version|language|package_major|prompt_version)` — shared across tenants, contains no tenant data.
- **Cost controls**: per-org daily token budget in Postgres, per-user rate limit, 20–30 s timeout, one retry, circuit breaker flipping to "unavailable" for 5 minutes.
- **Output safety**: markdown sanitised with raw HTML disabled; never executed; stored as plain text; drafts only, human approval required.
- **Degradation**: `AI_PROVIDER=disabled` → UI hides the feature, everything else unaffected. Asserted by a test.
- Runs on `waitUntil` post-ingest for pre-warming the top 5 findings of a scan, so the panel is instant when opened.

---

## 14. Cost assumptions

| Item | Plan | Included | First thing to break |
|---|---|---|---|
| Netlify | Free (Starter) | 100 GB bandwidth/mo, 300 build min/mo, deploy previews | Bandwidth on a heavy dashboard — unlikely early |
| Supabase | Free | 500 MB DB, 5 GB egress, 500K function invocations, 100 functions, 100 secrets, 1 GB Storage | **Project pauses after ~7 days of inactivity** |
| Supabase Pro | ~$25/mo | No pausing, 8 GB DB, 250 GB egress, 2 M invocations | **This is the first real recurring cost**, unchanged from v1, now the *only* paid item on the roadmap |
| AI provider | Free tier | Varies | Free tiers may train on submitted data — acceptable here only because we send rule metadata, never code |
| GitHub Actions | Customer's | — | Actions minutes are the customer's cost; say so in onboarding |

Invocations math: a 4-batch scan = ~5 invocations, plus ~1 per triage-status change via RPC (not a function), plus cron-driven worker runs (every 30 s ≈ 86,400/day → **2.6 M/month if left at 30 s**). That alone would exceed the free 500K. So: cron cadence must be **demand-driven** — `pg_cron` every 30 s but the worker returns immediately (~5 ms CPU) when the queue is empty; the cost is invocations, not CPU. Mitigations: run the drain cron at 60 s by default and tighten to 30 s only when a queue is non-empty (the cron job itself sets the cadence via `cron.alter_job`), or gate the dispatch inside Postgres so `pg_net` is only called when `pgmq` reports queue depth > 0. **This is the single most likely accidental cost in the design and must be specified in Phase 0**, not discovered later.

---

## 15. Risks

| # | Risk | Impact | Mitigation |
|---|---|---|---|
| 1 | **2 s CPU ceiling breached by ingest** | Ingest fails as `546`, scan appears partial, gate degrades | 250-finding batches, Postgres-side fingerprints, RPC bulk upsert, prefiltered entropy scan, CPU budget test as a release blocker |
| 2 | **Dropped batch read as "fixed"** | Users believe they're secure when they aren't | `batches_expected`/`batches_received`; auto-close requires all batches + `complete` |
| 3 | **RLS is now the only gate on read paths** | Cross-tenant data exposure | Same-migration RLS, CI assertion over `pg_class`/`pg_policies`, `security_invoker` views, pgTAP matrix, no `USING (true)` |
| 4 | **`SECURITY DEFINER` RPC forgets a tenant check** (RLS won't save it) | Cross-tenant write | Every RPC takes `org_id` and self-checks; pgTAP calls each RPC as a non-member |
| 5 | **Service-role key reaches the browser** | Total compromise | Never in `VITE_`; CI grep of `dist/`; import-restricted to 4 functions |
| 6 | **cron-driven invocation volume exceeds free tier** | Surprise bill or throttling | Queue-depth gate before `pg_net`, 60 s default cadence, documented in Phase 0 |
| 7 | **No resident worker → latency floor** | AI pre-warm/notifications delayed up to 60 s | `waitUntil` fast path for user-visible work; queue only for durable follow-ups; state the latency in the UI |
| 8 | **PostgREST exposes an unexpected table** | Data leak | `private` schema for sensitive tables; CI assertion; review `config.toml` exposed schemas |
| 9 | **Secret leak via a compromised action** | Catastrophic | Server-side secret guard, Gitleaks fields never serialised, fuzz tests |
| 10 | **Semgrep/Trivy noise → abandoned product** | No adoption | Advisory-first default, normalisation, `fixable` filters, baseline diffing |
| 11 | **Supabase free project pause** | Product looks broken | Documented; Pro is the sanctioned upgrade |
| 12 | **Scanner supply chain** (`@v1` tag hijack) | RCE in customer repo | SHA pinning everywhere, signed releases, minimal action deps, SBOM |
| 13 | **AI cost blowout / hallucination** | Budget, trust | KB-first, cache, budgets, circuit breaker, human-gated drafts |
| 14 | **Prompt injection via finding text** | Bad output | No tools, no execution, sanitised, human-approved, untrusted content delimited |
| 15 | **Deno bundle > 20 MB / > 5 MB server-side** | Deploy fails | Keep deps minimal; deploy via CLI (20 MB); CI size check |
| 16 | **Netlify deploy preview pointed at production Supabase** | Test data in prod | Non-production Supabase context for previews |

---

## 16. Phased roadmap

Same discipline — one module per task. Phases 1–3 are largely unchanged in intent; 4–5 are restructured for the runtime.

**Phase 0 — Foundations**
`frontend/ supabase/ action/ shared/ conformance/ docs/`; `netlify.toml` (§4.1); Supabase CLI config; lint/typecheck/CI; `.env.example`; ADR folder.
*Acceptance:* CI green on empty apps; `deno check`+`tsc`+`eslint` enforced; `shared/` compiles for **both** Node and Deno; self-scan workflows fail on a planted secret; **queue-dispatch cadence and cost model written down** (risk #6).

**Phase 1 — Auth and profiles** *(dep: 0)*
Supabase Auth, JWT handling via `supabase-js`, `profiles`, protected routes, session lifecycle.
*Acceptance:* sign-in/out works; expired/forged token rejected; `dist/` contains no service-role string (CI assertion); profile edit persists.

**Phase 2 — Tenancy, roles, RLS** *(dep: 1)*
`organisations` (personal org on signup), `organisation_members`, role model, RLS on every table in the creating migration, `app_is_member()`, pgTAP matrix.
*Acceptance:* pgTAP matrix green for every table × role × tenant; CI assertion that no table/view lacks RLS; cross-tenant read returns zero rows; role matrix enforced and tested.

**Phase 3 — Projects, repositories, GitHub App** *(dep: 2)*
`projects`, `repositories`, installation flow with signed `state`, `github-webhook` function with HMAC + enqueue, repo assignment.
*Acceptance:* install → bind → assign end-to-end with mocked GitHub; webhook returns 200 in < 50 ms CPU; uninstall stops ingest; App permissions verified against manifest in a test.

**Phase 4 — Scan action + scanner framework** *(dep: 0; parallel to 1–3)*
Action skeleton, OIDC exchange, Gitleaks + Semgrep adapters, shared schema, redaction, batching, exit codes.
*Acceptance:* golden fixtures normalise correctly; redaction fuzz passes; exits 1 on a planted secret; batch splitting correct at 250/501/1000 findings.

**Phase 5 — Ingestion, dedup, normalisation** *(dep: 3, 4)*
`ingest` function, validation, secret guard, `ingest_scan_batch` RPC, batch accounting, lifecycle, severity normalisation.
*Acceptance:* end-to-end from real action into local stack; idempotent retry; 409 on conflict; **CPU budget test green for 250 findings**; **missing batch → `partial` → no auto-close**; secret guard rejects with 422 + audit; 546/504 classified as retryable.

**Phase 6 — Vulnerability management UI** *(dep: 5)*
Triage table via PostgREST, filters, detail drawer, `transition_finding` RPC with audit, bulk actions.
*Acceptance:* filters by severity/scanner/status/`fixable`; status change writes `finding_events` + audit; non-member cannot transition (pgTAP); virtualised list performs at 100k rows; Playwright covers triage.

**Phase 7 — Policies and CI gates** *(dep: 5)*
Policy DSL, shared TS evaluator, conformance vectors, editor, `publish_policy` RPC, verdict history, SARIF.
*Acceptance:* conformance vectors pass from both action and worker; blocking mode fails a real workflow; advisory never blocks; missing bundle forces advisory (tested).

**Phase 8 — Dashboards, reporting, audit** *(dep: 6, 7)*
SQL views + cron-refreshed materialised views, trends, severity mix, CSV export, audit viewer.
*Acceptance:* aggregates correct against seeded data; export respects RLS; audit log immutable and admin-only; dashboard p95 < 300 ms.

**Phase 9 — AI assistant** *(dep: 6)*
KB, provider adapter, cache, context allowlist, sanitiser, drafts, budgets.
*Acceptance:* disabled → all else passes; context emits no repo/org/secret fields; cache hit rate demonstrated; sanitised output; drafts require approval.

**Phase 10 — Hardening and deployment** *(dep: all)*
Rate-limit RPCs, retention via cron, CSP, dependency review, threat model, runbook, Netlify + Supabase deploy.
*Acceptance:* threat model documented; zero high/critical on our own repo; retention deletes raw envelopes; runbook reproducible from scratch; free-tier limits documented with measured headroom.

---

## 17. Technology choices — rationale and limitations

| Choice | Why | Limitation to accept |
|---|---|---|
| **Supabase Edge Functions** | Zero servers, no cold-start problem for CI/webhooks, TS end-to-end with the action and frontend, generous Free invocations | **2 s CPU ceiling that money cannot raise**; no resident workers; no native binaries; 256 MB memory |
| **Supabase Postgres + RLS as primary** | One service for data + auth + policy enforcement; native `auth.uid()`; RLS testable with pgTAP | A single policy mistake is a tenant leak; requires the CI assertion and matrix as non-negotiable |
| **PostgREST + RPC over a custom API layer** | No function invocation for ordinary reads; queries compose in the client; far less code | Business logic spreads into SQL; `SECURITY DEFINER` discipline becomes critical |
| **Supabase Queues (pgmq)** | Enqueue atomically with the data write (impossible with SQS/Redis); archivable; no extra service | Pull-based with no built-in consumer — you must own the cron dispatch, and cron cadence sets your latency floor and your invocation bill |
| **Netlify** | Free static hosting with SPA fallback, deploy previews, header/CSP control | Static only; **do not** put API logic in Netlify Functions (would reintroduce a second runtime and an undisclosed cost path) |
| **Single TS policy evaluator** | Eliminates the v1 drift risk entirely | Must stay dependency-free so it bundles for both Node and Deno |
| **Action in TypeScript** | Required to run as a GitHub Action; auditable by the audience | Third deployment target to keep in sync — mitigated by `shared/` |

---

## 18. Decisions needed before implementation

1. **Personal organisations** for individual developers (§7) — recommend yes; uniform tenancy.
2. **Batch size 250** as the ingest unit (§3.2) — confirm, and accept that it is the tunable that absorbs CPU pressure.
3. **RLS-as-primary posture** (§8.3), including the CI assertion that no table/view lacks RLS. Accepting the confirmed stack accepts this risk; I want it explicitly acknowledged.
4. **PostgREST direct from browser** for reads, vs routing all reads through an Edge Function. Recommend direct (cheaper, faster); the alternative costs invocations and latency but restores a server-side check on every read.
5. **No source code to the LLM** in the MVP (§13).
6. **AI provider** — still deferred; adapter-first. No free-tier vendor in the catalog is a sound long-term commitment.
7. **Supabase Pro (~$25/mo)** — the pause behaviour makes Free unsuitable for a live product. Needs approval as the only recurring cost.
8. **Queue cadence vs cost** (§14) — 60 s default with queue-depth gating. Explicit decision because it's the likeliest surprise bill.
9. **Retention** — raw envelopes 30 days (Storage lifecycle), findings indefinite, audit 12 months, prompts not stored.
10. **No PDF reporting in the MVP** (§3.1) — would need a paid third party; defer.
11. **Scan profiles** for ZAP/Prowler, which don't fit the file-scanning model.
12. **Monorepo layout** — single repo with `frontend/ supabase/ action/ shared/ conformance/`; action published as a separate public repo for independent SHA-pinned versioning.

---

## 19. Summary

The confirmed stack is workable and, in three specific ways, better than v1: the ingest path no longer depends on a sleeping server, the policy engine can no longer diverge across two languages, and there is one fewer hosting dependency. It is also simpler to operate — no containers, no broker, no worker to supervise.

It is not free of trade-offs, and they are concentrated in three places:

1. **A hard 2 s CPU ceiling per invocation** that no plan tier raises. This dictates a thin-function/fat-database design, 250-finding batches, Postgres-side fingerprinting, and a CPU budget test as a release blocker.
2. **RLS promoted to a primary control**, because the browser talks to PostgREST directly. This is acceptable but only with the CI assertion and the pgTAP matrix treated as non-negotiable rather than nice-to-have.
3. **No resident worker**, so asynchronous work is cron-drained with a latency floor and an invocation cost curve that must be specified before, not after, it surprises us.

Everything else — the scanner framework, the envelope, the fingerprint and lifecycle rules, severity normalisation, the local policy gate, the AI assistant's data minimisation — carries over from v1 with only the hosting-specific adjustments documented above.

No application code, migrations, packages, or external connections were created. Files changed: `docs/architecture-review.md` (rewritten) and `docs/archive/architecture-review-v1-fastapi.md` (the superseded revision, preserved). `AGENTS.md` has **not** been modified — the proposed changes are in the accompanying message for your approval.
