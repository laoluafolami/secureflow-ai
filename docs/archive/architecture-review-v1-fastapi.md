# SecureFlow AI — Architecture Review & Implementation Plan

> Status: **proposal, awaiting approval.** No application code, dependencies, database tables or external connections have been created.
>
> Reviewed inputs: `AGENTS.md` and the empty working directory (only `AGENTS.md`, `.git`, `.freebuff` present).

One note on tooling before the review: the service catalog was checked for the two genuine third-party decisions here (LLM provider for the assistant, and free-tier hosting). It returned no suitable free-tier hosting option and only an enterprise, sales-led AI platform (BytePlus/ModelArk) for the assistant — which contradicts the free-tier and minimal-spend requirements. The plan therefore recommends a **provider-agnostic adapter** with named fallbacks rather than committing to a vendor now; the specific choices are flagged in §13 and §17 as decisions for you.

---

## 1. Product architecture and component responsibilities

The single most important architectural fact is that **the platform is not in the scanning path**. Scanning happens in the customer's GitHub Actions runner; the platform is a control plane that receives structured, redacted *evidence* and a verdict that was already computed client-side.

### 1.1 Trust zones

| Zone | Contents | Trust posture |
|---|---|---|
| **A. Customer environment** | Their repo, runner, secrets, `GITHUB_TOKEN` | We must assume it is hostile *and* that the customer must assume *we* are hostile. No customer secrets may cross into B. |
| **B. Public scan action** | `secureflow-ai/scan-action` (TypeScript, published, SHA-pinned) | Supply-chain boundary. Must be small, auditable, dependency-minimal, and never hold long-lived platform credentials. |
| **C. Ingest edge** | `POST /v1/ingest/*`, `POST /v1/webhooks/github` | Internet-facing, receives attacker-influenceable input. Treat every byte as untrusted. |
| **D. Control plane** | FastAPI service | Trusted. All authorisation decided here. |
| **E. Data plane** | Supabase Postgres + RLS | Second, independent authorisation layer (defence in depth), not the only one. |
| **F. AI provider** | External LLM API | Optional, swappable, and *out of the critical path*. Receives the minimum possible context. |

### 1.2 Data flow

```
Customer repo ──► GitHub Actions runner
                    │ 1. run gitleaks / semgrep / trivy / checkov  (local, no upload of source)
                    │ 2. normalise to canonical FindingRecord
                    │ 3. REDACT + assert-no-secrets
                    │ 4. evaluate policy bundle locally  ──► exit code (0/1/2)
                    │ 5. upload SARIF to GitHub code scanning (free, customer-side)
                    └─ 6. POST signed envelope ──► /v1/ingest/scans

Control plane:  OIDC token exchange ─► validate ─► re-validate schema
                ─► secret-guard ─► canonical fingerprints ─► dedup/upsert
                ─► policy_evaluation record ─► (async) trends, audit, AI pre-warm

Dashboard (React SPA) ─► FastAPI (JWT) ─► Postgres (RLS)
```

Two consequences worth stating explicitly, because they drive most of the design:

- **Platform downtime never breaks customer CI.** Policy is evaluated locally, and ingestion is asynchronous with retry. This is what makes free-tier hosting (which sleeps) viable.
- **The platform never needs repository read access.** It learns repo identity from installation metadata and webhooks, and commit identity from the envelope. No installation access token is minted in the MVP, which removes the entire class of over-broad-read risk.

### 1.3 Component inventory

| Component | Responsibility | Explicitly NOT responsible for |
|---|---|---|
| Scan action (TS) | Orchestrate scanners, normalise, redact, evaluate policy, upload | Storing history, deciding authorisation, calling an LLM |
| Ingest API | Authenticate, validate, secret-guard, dedup, persist | Interpreting raw tool output formats |
| Findings service | Lifecycle (open→fixed/accepted/ignored), correlation | Detecting vulnerabilities |
| Policy engine | Deterministic verdict from findings + policy | Explaining *why* a rule matters (that's AI/UI copy) |
| AI assistant | Explain, suggest remediation, draft ticket text | Gating CI, deciding severity, detecting issues |
| Audit service | Append-only record of security/admin actions | Being editable by tenants |

---

## 2. Recommended frontend structure

React 18 + TypeScript + Vite. Additions recommended: **TanStack Query** (server state), **React Router**, **Zod** (runtime validation of API responses), **Tailwind + Radix primitives** (shadcn-style, no heavy component library), **react-hook-form**. No Redux — the query cache is the state store.

```
frontend/src/
  app/            router.tsx, providers.tsx, queryClient.ts, errorBoundary.tsx
  features/
    auth/         login, callback, session hook, ProtectedRoute
    organisations/ org switcher, members, roles, invitations
    projects/     project list/detail, repo linking, onboarding wizard
    scans/        scan history, scan detail, scanner health
    findings/     triage table (virtualised), filters, finding detail drawer, bulk actions
    policies/     policy editor (YAML + form), gate simulation, verdict history
    assistant/    explanation panel, remediation draft, "review before apply" flow
    audit/        filterable audit log (org admin only)
    dashboard/    posture summary, trend charts (Recharts), severity mix
  components/ui/  design-system primitives
  lib/            apiClient.ts, supabaseClient.ts, schemas/, formatters
  routes/
```

**Key decision: the SPA never talks to Postgres directly.** Even though Supabase's `supabase-js` could query tables under RLS, all data access goes through FastAPI. Reasons: (a) authorisation logic stays in one auditable place rather than being split across ~15 RLS policies and the client; (b) business rules (dedup, lifecycle, policy evaluation) can't live in the client; (c) RLS remains a genuine *second* layer instead of the only one, satisfying AGENTS.md §4 "never rely on frontend checks alone". `supabase-js` is used **only** for sign-in/sign-out/session refresh.

*Limitation:* more backend endpoints to write than a PostgREST shortcut. Worth it for a security product.

Other frontend rules: no secrets in the bundle (only `VITE_SUPABASE_URL` + anon key, which are public by design); findings/messages rendered as text (React escapes by default) and AI markdown through a sanitiser with raw HTML disabled; findings tables virtualised from the start — a monorepo can produce tens of thousands.

---

## 3. Recommended backend structure

Python 3.12, FastAPI, SQLAlchemy 2.x, **async with `asyncpg`** for the ingest path, Pydantic v2, Alembic, `structlog` for JSON logs, `httpx` for GitHub/AI calls.

```
backend/app/
  main.py                  app factory, middleware, health
  core/                    config.py (pydantic-settings), security/jwt.py, errors.py,
                           logging.py, ratelimit.py, redaction_guard.py
  api/v1/                  auth.py orgs.py members.py projects.py repositories.py
                           scans.py findings.py policies.py assistant.py audit.py
                           ingest.py webhooks.py health.py
  db/                      session.py (per-request transaction + RLS GUC), base.py
  models/                  SQLAlchemy ORM
  schemas/                 request/response models, strict (extra="forbid")
  services/                authorisation.py projects.py scans.py findings.py
                           dedup.py policy.py assistant.py audit.py
  ingest/                  envelope.py validate.py normalise.py dedup.py persist.py
  github/                  app_auth.py (App JWT), webhooks.py (HMAC), oidc.py
  workers/                 runner.py (Postgres-queue consumer), ai_jobs.py, retention.py
backend/tests/             unit/ integration/ rls/ fixtures/golden/ conformance/
```

Layering rule: `api → services → models`. Routers do authn + schema validation only; services own authorisation decisions and transactions. Ingest is a separate sub-package because it has a different threat model and a different DB role.

Background work without Redis: a `jobs` table consumed with `SELECT … FOR UPDATE SKIP LOCKED`, run by a worker process. *Limitation:* no built-in retry visibility or scheduling UI; mitigate with a `job_runs` table and structured logs. Acceptable at MVP volume, and it removes a paid dependency.

---

## 4. Database entities, relationships and tenant isolation

### 4.1 Tenancy model

**Recommendation: every account is an organisation.** On signup, create a personal organisation (`is_personal = true`) with the user as `owner`. Individual developers and teams then follow *one* code path, one authorisation check, one set of RLS policies. This is the highest-leverage simplification available and avoids the classic bug class where the "personal" branch quietly skips an isolation check.

Single database, shared schema, `org_id` **denormalised onto every tenant table** (including `findings` and `scan_scanners`). This matters: RLS policies that require joins to reach `org_id` are slower and far easier to get subtly wrong.

### 4.2 Core schema

```
profiles(id PK → auth.users.id, display_name, avatar_url, created_at)
organisations(id, name, slug UNIQUE, is_personal, created_by, created_at, deleted_at)
organisation_members(org_id, user_id, role, status, invited_by,
                     PK(org_id,user_id))  role ∈ owner|admin|security_manager|developer|viewer
github_installations(id, installation_id UNIQUE, account_login, account_type,
                     org_id NULL, suspended_at, permissions jsonb, created_at)
projects(id, org_id NOT NULL, name, slug, UNIQUE(org_id,slug), created_at, archived_at)
repositories(id, project_id, github_repo_id BIGINT UNIQUE, full_name UNIQUE,
             default_branch, private, archived, installation_id)
scans(id, org_id, project_id, repository_id, external_id, commit_sha, ref, event,
      status, started_at, completed_at, action_version, UNIQUE(project_id, external_id))
scan_scanners(id, org_id, scan_id, scanner_id, tool_version, status, config_hash,
              finding_count, truncated, error_code)
findings(id, org_id, project_id, fingerprint, scanner_id, rule_id, category,
         severity, raw_severity, confidence, cvss, title, package jsonb,
         status, first_seen_scan_id, last_seen_scan_id, resolved_at,
         UNIQUE(project_id, fingerprint))
finding_occurrences(id, org_id, finding_id, scan_id, commit_sha, path,
                    start_line, end_line, message, UNIQUE(finding_id, scan_id, path, start_line))
finding_events(id, org_id, finding_id, actor_type, actor_id, from_status, to_status, reason, at)
security_policies(id, org_id, project_id, version, mode, config jsonb, updated_by, active)
policy_evaluations(id, org_id, scan_id, policy_version, verdict, blocking_count, detail jsonb)
remediation_tasks(id, org_id, finding_id, status, source, model, content, created_by, assigned_to)
audit_logs(id, org_id, actor_type, actor_id, action, target_type, target_id,
           ip, user_agent, metadata jsonb, created_at)   -- append-only
ingest_tokens(id, project_id, token_prefix, token_hash, revoked_at, last_used_at)
jobs(id, kind, payload, run_after, attempts, locked_at)
```

Deliberate choices:

- **`findings` vs `finding_occurrences`.** A finding is the *logical* vulnerability with a lifecycle; occurrences are where it was seen in a specific scan. Without this split, "is it fixed?" is unanswerable and every re-scan duplicates rows.
- **`scanner_status` is recorded per scanner per scan.** Absence of a finding is only evidence of a fix if that scanner ran successfully. This drives the auto-close rule in §7.3.
- **`repositories.github_repo_id` is unique globally**, which prevents two projects claiming the same repo and silently receiving each other's scan results.
- **`audit_logs` is append-only** — no UPDATE/DELETE grants to any application role; enforced by GRANTs, not just policy.

### 4.3 RLS strategy

Two DB roles:

- `app_user` — RLS **enforced**; used for all dashboard requests.
- `app_service` — `BYPASSRLS`; used **only** by the ingest path and workers. Code review rule: `app_service` may only be imported from `ingest/` and `workers/`.

Because the FastAPI connection is a direct Postgres session, `auth.uid()` from Supabase is **not** populated (that only happens via PostgREST/GoTrue). Recommended pattern:

```sql
create function app.current_user_id() returns uuid
language sql stable as $$ select nullif(current_setting('app.user_id', true),'')::uuid $$;

create function app.is_member(p_org uuid, p_min_role text default 'viewer')
returns boolean language sql stable security definer set search_path = public
as $$ select exists (
  select 1 from organisation_members m
  where m.org_id = p_org and m.user_id = app.current_user_id()
    and m.status = 'active'
    and app.role_rank(m.role) >= app.role_rank(p_min_role)); $$;
```

Every request sets `app.user_id` with `SET LOCAL` inside its transaction (`db/session.py`). This works identically through the Supabase pooler and in `psql`-based RLS tests — which is what makes the mandatory RLS tests practical.

Write posture:

| Table | `authenticated` | Rationale |
|---|---|---|
| `scans`, `scan_scanners`, `finding_occurrences`, `policy_evaluations` | SELECT only | Written exclusively by ingest |
| `findings` | SELECT; status changes via `SECURITY DEFINER` RPC that checks `developer`+ | Prevents forging severity/fingerprint |
| `organisations`, `organisation_members`, `projects`, `repositories` | SELECT for members; write for `admin`+ | |
| `security_policies` | SELECT; write for `security_manager`+ | |
| `audit_logs` | SELECT for `admin`+; no write ever | Append-only |
| `ingest_tokens` | no access at all | Secret material |

RLS must be verified by a parameterised test that, for **every table × every role × cross-tenant**, asserts zero rows (§12). This is an AGENTS.md requirement and belongs in Phase 2, not later.

---

## 5. GitHub App and GitHub Actions integration

### 5.1 Permissions (least privilege, deliberately minimal)

| Permission | Level | Why |
|---|---|---|
| Metadata | read | Mandatory for any GitHub App. Gives repo identity/visibility. |
| Contents | **none** | Sources are checked out by Actions' own `GITHUB_TOKEN`. We never clone. |
| Actions | none | Scan metadata arrives in the ingest envelope. |
| Pull requests | **none** | PR comments are posted by the action using `GITHUB_TOKEN`. |
| Checks / Statuses | none | The workflow job status *is* the gate. |
| Administration | none | |

Webhooks: `installation`, `installation_repositories`, `repository` (renamed/transferred/deleted/archived). **Defer `push`** — it's high volume and the envelope already carries the commit SHA; add it later only for "scan coverage" reporting.

Implications of dropping `pull_requests: write` and `contents: read`: no ability to comment or read code as the platform. That is a deliberate trade — PR feedback is produced from inside the workflow where `GITHUB_TOKEN` with `pull-requests: write` is granted *by the customer's workflow file*, which they can audit and revoke.

### 5.2 Install flow

1. User clicks **Connect GitHub** in the org settings → GitHub App installation page with a signed `state` (org id + nonce, 10-minute expiry, single-use, stored server-side).
2. Callback receives `installation_id` + `state`; backend verifies `state`, then calls `GET /app/installations/{id}` with an App JWT (RS256, 10-min `exp`) to confirm the installation is real and matches the claimed account.
3. Bind `installation_id → org_id`; ingest `installation_repositories` to create `repositories` rows in a *pending* state.
4. User assigns repositories to `projects` in the UI.

Uninstall → `installation.deleted` webhook → mark `suspended_at`, stop accepting ingest for that installation, retain historical findings read-only.

### 5.3 Authentication of the action (the piece the brief omits)

A long-lived platform API key committed to every customer repo is unacceptable. Use **GitHub Actions OIDC**:

1. Workflow grants `permissions: id-token: write`.
2. Action requests a token with `audience=secureflow-ingest` from `ACTIONS_ID_TOKEN_REQUEST_URL`.
3. `POST /v1/ingest/token` with that JWT. Backend verifies signature against `https://token.actions.githubusercontent.com/.well-known/jwks`, then checks `iss`, `aud`, `exp`/`nbf`, `iat` freshness (≤ 5 min), `repository`, `repository_owner` — and that the repo resolves to a linked `project` in a non-suspended installation. Replay protection via `jti` cache.
4. Backend returns a **scoped** token: 15-minute JWT with `project_id`, `max_findings`, `max_bytes`. The action never sees anything broader.

Fallback for local development / non-GitHub CI: a per-project **ingest key** (`sfk_<prefix>_<secret>`, hashed with Argon2 at rest, shown once, revocable, prefix-indexed). Documented as lower assurance.

### 5.4 Workflow integration model

Recommended: a **customer-owned workflow file** added by an onboarding wizard, plus a reusable workflow the customer calls. The App does **not** write workflow files (that would need `contents: write` and is a supply-chain liability).

```yaml
permissions: { contents: read, id-token: write, security-events: write, pull-requests: write }
jobs:
  secureflow:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@<sha>          # full history for gitleaks
        with: { fetch-depth: 0 }
      - uses: secureflow-ai/scan-action@<sha> # pinned by SHA, not tag
        with:
          scanners: gitleaks,semgrep,trivy,checkov
          policy-mode: advisory               # advisory | blocking
```

Scheduled scans are a `schedule:` trigger the customer opts into — we cannot and should not trigger scans ourselves. Note in onboarding that **Actions minutes are the customer's cost**; keep the default job to one runner, cache the Trivy DB, and use `--jobs` parallelism inside Semgrep.

---

## 6. Scanner integration and standardised finding format

### 6.1 Where the adapter lives

**Normalisers live in the action (TypeScript), not the backend.** Rationale: redaction must happen where the raw output exists, before any network call (requirement 2 and 3). Shipping raw tool JSON to the server "to be redacted later" would violate the brief and create an unavoidable leak window.

The backend therefore contains **zero tool-specific parsing** — only a schema, an allowlist of scanner ids, and optional enrichment tables (e.g. advisory metadata for a CVE). This removes the dual-parser drift problem entirely.

### 6.2 Scanner plugin contract

```ts
interface ScannerAdapter {
  id: 'gitleaks' | 'semgrep' | 'trivy' | 'checkov';
  toolVersion(): Promise<string>;
  configHash(): Promise<string>;          // hash of the ruleset/flags actually used
  requires(): InputSelector[];            // 'git-history' | 'source-tree' | 'lockfiles' | 'iac' | 'container-image'
  run(ctx: RunContext): Promise<RawResult>;   // spawn + capture JSON report
  normalise(raw: RawResult): FindingRecord[];
  redact(f: FindingRecord): FindingRecord;
}
```

Adding ZAP, Syft, zizmor, OSV-Scanner or Prowler later = one new folder implementing this interface + a registry entry. No backend change. Prowler and ZAP are special: ZAP needs a running target and Prowler needs cloud credentials, so both need a different `InputSelector` ("requires deployable target" / "requires cloud credentials") and should be gated in the UI as separate scan profiles, not folded into the default job. Flag this now so the registry isn't designed as if all scanners are static-file scanners.

### 6.3 Canonical finding record

```json
{
  "scanner_id": "semgrep",
  "rule_id": "python.lang.security.audit.dangerous-subprocess-use",
  "category": "sast",
  "title": "Dangerous subprocess usage",
  "message": "Detected user input passed to subprocess… (truncated 1024)",
  "severity": "high",
  "raw_severity": "ERROR",
  "confidence": "high",
  "cvss": null,
  "location": { "path": "src/app.py", "start_line": 42, "end_line": 44, "symbol": "handler.run" },
  "package": null,
  "references": ["https://semgrep.dev/r/…"],
  "snippet_hash": "sha256:…",
  "redactions": ["secret_value", "author_email"]
}
```

Envelope: `schema_version`, `scan` (external_id, commit_sha, ref, event, started_at, completed_at, action_version, runner_os), `scanners[]` each with `status ∈ complete|partial|failed`, `tool_version`, `config_hash`, `truncated`, `findings[]`.

Hard rules enforced by both sides:

- **Gitleaks: the `Secret` and `Match` fields are never serialised.** Transmit `rule_id`, path, line, commit SHA, entropy *bucket* (not value), and a `snippet_hash` only. Commit author emails are dropped (PII, no product value).
- Message fields truncated to 1 KB, references to 10 URLs matching `https?://`, paths to 400 chars.
- `truncated: true` when the per-scanner cap (default 1,000 findings) is hit, so the UI can say "partial scan" instead of implying cleanliness.

*Limitation:* because we never upload snippets, remediation quality for free-text rules is lower than a tool that reads code. That's the correct trade for this product.

---

## 7. Scan-result ingestion, deduplication and severity normalisation

### 7.1 Validation pipeline (in order, each stage is a hard gate)

1. **Transport auth** → resolve `project_id` from the scoped token, not from the payload.
2. **Limits**: 2 MB body, gzip only, `Content-Type: application/json`, 30 s timeout.
3. **Schema**: Pydantic strict, `extra="forbid"`, enums for categories/severities/scanner ids.
4. **Semantics**: commit SHA `^[0-9a-f]{40}$`; repo in payload must equal the token's project repo; `external_id` uniqueness; scanner id in allowlist; per-scanner finding cap; path safety (no absolute paths, no `..`, no NUL, no backslashes).
5. **Secret guard** (see 7.2).
6. **Normalise** → canonical fingerprints.
7. **Persist** in one transaction: `scans` → `scan_scanners` → `findings` upsert → `finding_occurrences` → `finding_events` → `policy_evaluations`.
8. Respond `202 {scan_id}`. Duplicate `external_id` → `200` with the existing id (idempotent retry). Same `external_id`, different content hash → `409`.

### 7.2 Secret guard — the most important control in the system

Because the action runs in an environment we don't control, "the action redacted correctly" cannot be an assumption. So the ingest path independently scans **every string field** of the envelope for:

- known credential prefixes (`ghp_`, `gho_`, `AKIA`, `sk-`, `xox[baprs]-`, `-----BEGIN … PRIVATE KEY-----`, `eyJ…` JWT shape),
- high-entropy tokens (Shannon entropy over 20+ char base64/hex runs, with an allowlist for commit SHAs, hashes and rule ids),
- private-key and connection-string patterns.

On match: **reject the whole payload** with `422`, return only the field path and rule name (never the value), write an `audit_logs` entry `ingest.rejected.secret_leak`, and surface a repair hint in the action's logs. This makes requirement 3 a server-side invariant rather than a client-side promise.

*Limitation:* entropy heuristics produce false positives (e.g. a legitimate base64 blob in a message). Mitigation: allowlisted structural fields, and a documented "report too generic" escape hatch that still rejects but tells the user which rule fired.

### 7.3 Deduplication

**Fingerprint** (stable across line moves and re-scans):

```
fingerprint = sha256(
  scanner_id + "|" + category + "|" + rule_id + "|" +
  normalise_path(path) + "|" + identity_key
)
identity_key = symbol ?? package("ecosystem:name") ?? enclosing_block_selector ?? "file"
```

Line numbers are **excluded** by design — otherwise every edit above a finding creates a "new" finding and destroys trend data. The server recomputes the fingerprint rather than trusting the client's, because a malicious client could otherwise collapse all findings into one.

**Cross-tool correlation, not merging.** Trivy and OSV-Scanner will both report the same CVE, and Gitleaks and Semgrep may both flag a hardcoded secret. In the MVP, keep them as separate findings (provenance and fix instructions differ) but compute a `correlation_key` (`cve:CVE-2024-x` / `pkg:npm/lodash` / `secret:path:line`) so the UI can group and the dashboard doesn't double-count. Merging is a later feature; merging early destroys auditability.

**Lifecycle / auto-close:**

- New fingerprint in a completed scan → `open` (or `reopened` if previously `fixed`).
- Present in scan *N*, absent in scan *N+1* on the **default branch**, and that scanner's status was `complete` → `fixed`, `resolved_at` set.
- Absent because the scanner `failed`/`partial`, or the file was deleted, or the branch isn't the default branch → **no state change**. This guard is what stops a crashed Semgrep run from marking 400 findings as fixed.
- `accepted` / `false_positive` are human states and are never auto-closed.

**Scope:** only default-branch scans mutate finding status. PR-branch scans create occurrences and policy verdicts but are marked `ephemeral` so feature branches don't oscillate the backlog.

### 7.4 Severity normalisation

Each tool gets an explicit map into `critical | high | medium | low | info`, with `raw_severity` always preserved for transparency.

| Tool | Source of truth | Mapping | Limitation |
|---|---|---|---|
| Trivy | CVSS v3 score when present, else vendor `Severity` | ≥9.0 critical, 7.0–8.9 high, 4.0–6.9 medium, 0.1–3.9 low, else unknown | CVSS 4.0 needs an explicit branch; unknown ≠ low (never auto-downgrade) |
| Semgrep | `metadata.severity` → `metadata.impact/confidence` → `ERROR/WARNING/INFO` | ERROR→high, WARNING→medium, INFO→low; escalate when `impact: high` | Semgrep `ERROR` is *not* critical; naive mapping badly overstates |
| Checkov | Tool severity | CRITICAL/HIGH/MEDIUM/LOW pass through | Checkov rarely emits CRITICAL; most IaC misses are HIGH |
| Gitleaks | None (no severity field) | Rule-class heuristic: private keys, cloud root creds, DB URLs → critical; generic/API keys → high; test fixtures/example paths → low | Heuristic and wrong sometimes; surface the reason in the UI and let policy override per rule |

Two derived fields are worth more than severity for triage: `fixable` (a fixed version exists) and `in_production_scope` (direct, non-dev dependency). Both come free from Trivy/OSV metadata and cut noise dramatically.

---

## 8. Security policy and CI/CD gate implementation

### 8.1 Declarative policy DSL

Policies are stored as JSON (authored as YAML in the UI), versioned per project, and never contain executable logic.

```yaml
version: 1
name: default-baseline
mode: advisory            # advisory | blocking
fail_if:
  any:
    - severity: [critical]                      # anywhere, any scanner
    - category: [secret], severity: [high]
    - cvss_gte: 7.0, fixable: true
    - scope: new_in_pr, severity: [high, critical]
exceptions:
  - rule_id: CKV_AWS_18
    until: 2027-03-01
    reason: "SEC-123 — bucket versioning tracked"
    approved_by: "<user uuid>"
```

### 8.2 Where the verdict is computed — the key design decision

**Recommended: evaluate locally in the action; the server records the verdict and re-evaluates for the UI.** Because requirement 6 demands that scanning and enforcement keep working when a service is unavailable, and because free-tier hosting sleeps, making CI depend on a synchronous API call would be an own goal. The action fetches a signed policy bundle (policy version + exit behaviour + base-branch fingerprint set) at job start, with a committed fallback in `.secureflow/policy.yml`; if neither is available, it runs **advisory**.

*The real risk here is implementation drift* between the TypeScript evaluator (CI) and the Python evaluator (UI, what-if simulation, reporting). Mitigation, which I consider mandatory: a **shared conformance suite** of `(policy, findings) → expected verdict` JSON vectors in `conformance/`, executed by *both* test suites in CI. If the two ever disagree, the build fails. This is far cheaper than discovering that the dashboard and the gate disagree in production.

*Simpler alternative:* make the gate a server call with `fail-open`. Rejected — it inverts the availability property the brief explicitly asks for.

### 8.3 Gate semantics in CI

- Exit `0` pass, `1` policy failure, `2` scanner/runtime error. Distinguishing 2 from 1 stops a Trivy DB download failure from looking like a security regression.
- Advisory mode always exits `0` but annotates the PR and posts the verdict.
- `scope: new_in_pr` compares against the base branch's last successful scan fingerprints — supplied in the policy bundle. If unavailable, treat all findings as new **and force advisory**, never blocking.
- Always upload SARIF via `github/codeql-action/upload-sarif` (free) so findings appear in GitHub's Security tab. Cheap, and it's the single feature most likely to drive adoption.
- Per-repo `continue-on-error` documentation for teams that want visibility before enforcement.

---

## 9. AI assistant architecture

### 9.1 Position in the system

```
finding ──► context builder (whitelist) ──► cache lookup ──► provider adapter ──► sanitiser ──► remediation_tasks
                     │                         │                                   │
                     └─ curated rule KB (static, free, deterministic) ─────────────┘
```

The assistant is **read-only and optional**. If `AI_PROVIDER=disabled` or the provider 5xxs, every other feature works and the UI hides the entry point.

### 9.2 Data minimisation (hard rule)

The context builder emits an allowlisted object only: `rule_id`, `category`, `language`, `relative path basename`, truncated `message`, `package@version`, `severity`. Never: repository or organisation name, commit author, tokens, secrets, or file contents.

**Recommendation: no source code leaves the platform to an LLM in the MVP.** Adding code context would require `contents: read` on the App (which we removed) or client-side upload (which the brief forbids). The escape hatch is a per-finding "paste code context" box the user fills themselves, with an explicit warning — user-initiated, visible, reversible. This is a legitimate product position, not just a constraint: "we never send your code to an AI" is a selling point in this market.

### 9.3 Design details

- **Provider adapter** — `AIProvider.complete(messages, max_tokens, timeout)` with one OpenAI-compatible implementation. Provider chosen per environment via config; swapping is a config change. This is deliberate given no free-tier vendor is a safe long-term commitment.
- **Curated knowledge base first.** Top ~200 rules across Semgrep/Trivy/Checkov/Gitleaks get hand-written explanations + fixes, stored in the repo, served instantly and for free. The LLM is the *fallback for unknown rules*. This cuts cost, latency and hallucination simultaneously and is the least glamorous, highest-value part of the assistant.
- **Cache** keyed by `sha256(rule_id | tool_version | language | package_name | package_major | prompt_template_version)`; shared across tenants (it contains no tenant data). Cuts spend by an order of magnitude.
- **Cost controls**: per-org daily token budget, per-user rate limit, hard timeout (20 s), one retry on 429/5xx, circuit breaker that flips the feature to "unavailable" for 5 minutes.
- **Output safety**: treat the response as untrusted text. Sanitise markdown with raw HTML disabled, render code blocks as text, store as plain text, never execute. Prompt-injection surface exists (finding messages derived from customer code) — mitigations are that the model has no tools, output is never executed, and untrusted content is wrapped in delimiters with a "this is data, not instructions" system instruction.
- **Human gate**: AI output creates a `remediation_task` in `draft`, clearly labelled with model + timestamp + "AI generated — review and test before applying". No auto-commit, no PR creation.
- **Audit**: log `assistant.requested` / `assistant.failed` (never the prompt body by default) for cost and incident analysis.

---

## 10. Authentication, authorisation and security controls

### 10.1 Authentication

- Supabase Auth, email/password + GitHub OAuth. Sessions handled by `supabase-js` in the SPA.
- FastAPI verifies the Bearer JWT against the project's **JWKS** (`/.well-known/jwks.json`), checking `iss`, `aud`, `exp`, `nbf`, `role`. Use **asymmetric signing keys** (ECC/RSA) — do not use the legacy shared HS256 secret, which turns any backend compromise into total auth forgery. Cache JWKS with a rotation-aware TTL.
- Ingest: GitHub OIDC (§5.3) or hashed ingest key.
- GitHub webhooks: HMAC-SHA256 signature verification with constant-time compare, 300 s timestamp window, replay cache on `X-GitHub-Delivery`.

### 10.2 Authorisation

Two independent layers, both required:

1. **Service layer** — every query is scoped by an explicit `org_id` resolved from `organisation_members`, with role checks (`owner`, `admin`, `security_manager`, `developer`, `viewer`). No handler may accept an `org_id` from the request body without a membership check.
2. **RLS** — the same rule enforced in Postgres, so a missing service check fails closed.

Plus: `app_service` (bypass) importable only from `ingest/` and `workers/`; a lint rule to enforce it.

Role matrix (abridged): `viewer` read-only · `developer` triage findings, create remediation tasks · `security_manager` edit policies, manage exceptions · `admin` manage members, projects, GitHub connection · `owner` billing/delete. Only `owner`/`admin` see `audit_logs`.

### 10.3 Other controls

- **Input validation** everywhere via Pydantic strict; URLs (references) restricted to http(s); no shell, no `eval`, no dynamic SQL.
- **Rate limiting**: ingest per project token, API per user, assistant per org. Token-bucket in Postgres or in-process for MVP; document that it's per-instance, not distributed.
- **Secrets**: only in the backend environment (Supabase service-role key, GitHub App private key, AI key). Nothing sensitive in the frontend bundle; `.env.example` lists names only. GitHub App private key loaded from env/secret store, never from the repo.
- **Audit log**: sign-in, org/member changes, GitHub install/uninstall, policy edits, exception creation, finding status changes, ingest rejections, AI invocations. Append-only.
- **Retention**: raw envelope payloads 30 days, findings indefinite, AI prompts not stored, audit logs 12 months.
- **CSP** on the SPA (`default-src 'self'`), HSTS, `X-Content-Type-Options`, strict CORS to the dashboard origin only.
- **Dogfooding**: the SecureFlow repo scans itself with Gitleaks/Semgrep/Trivy/Checkov plus `zizmor` on its own workflows, and branch protection requires the gate to pass.

---

## 11. Testing strategy

| Layer | What | Tooling |
|---|---|---|
| Unit | Normalisers against **checked-in golden JSON from real tool runs** (one fixture per tool per finding shape) | pytest / vitest |
| Unit | Severity mapping, fingerprint stability (line-move must not change fingerprint; different package must) | pytest |
| Security | **Redaction fuzz**: generate payloads containing known secret patterns; assert none appears in any serialised output and the ingest guard rejects | hypothesis + vitest |
| Contract | One JSON Schema, validated by both the action's serializer tests and the backend's deserialiser tests | shared `schemas/` |
| Conformance | Shared policy vectors `(policy, findings) → verdict` run by **both** TS and Python evaluators | shared `conformance/` |
| Integration | Ingest happy path, duplicate delivery (idempotent), 409 conflict, oversize, malformed, unknown scanner, failed scanner → no auto-close | pytest + testcontainers Postgres |
| AuthN | OIDC: wrong audience, wrong repo, expired, replayed `jti`, unlinked project → 401/403; webhook bad HMAC → 401 | pytest |
| **RLS** | Parameterised matrix: every table × role × cross-tenant → zero rows; and write attempts rejected for `app_user` | pytest against Supabase-local Postgres |
| E2E | Signup → personal org → connect GitHub (mock) → project → finding triage → policy edit | Playwright |
| Live gate | Nightly: run the action against a fixture repo, assert exit codes 0/1/2 and that ingest received a valid envelope | GitHub Actions |
| Performance | Ingest 1,000 findings under 2 s; findings table page under 300 ms at 100k rows | locust + seeded DB |

The RLS matrix and the redaction guard are the two suites that must exist before any tenant-facing feature ships. AGENTS.md requires RLS to be *tested*, not merely enabled.

---

## 12. Free-tier hosting and deployment

| Piece | Recommendation | Free-tier reality / limitation |
|---|---|---|
| Frontend | Cloudflare Pages (or Vercel) | Genuinely free, no cold start, preview deploys per PR. Fine. |
| Backend | Render free web service (alternative: Koyeb / Fly.io) | **Sleeps after ~15 min idle; ~50 s cold start.** Acceptable *only because* ingestion is async with retry and the gate is local. Dashboard first-load after idle is slow — mitigate with a loading skeleton, not with a keep-alive hack. |
| Worker | Run in-process with a Postgres advisory lock for MVP | A second free service also sleeps; advisory lock prevents double-processing. Split out when volume justifies it. |
| Database/Auth | Supabase free | 500 MB, 2 projects. **Free projects pause after ~7 days of inactivity**, which is unacceptable for a live product. This is the first real cost: Supabase Pro (~$25/mo). Flagged as a decision in §17. |
| AI | Provider-agnostic; free tiers exist (e.g. Google AI Studio, Groq, OpenRouter free models) | Free tiers often reserve the right to train on submitted data. Since we send only rule metadata this is tolerable, but it must be documented and the provider enum must make the data-handling terms visible in config. |
| Monitoring | Structured JSON logs + Sentry free tier | Keep PII and secrets out of log payloads; enforce with a log filter and a test. |
| CI | GitHub Actions free minutes for our own repo; scans use a fixture repo | Actions minutes are the *customer's* cost — say so in onboarding. |

Deployment shape: static frontend on a CDN, one FastAPI container, one Postgres (Supabase), one worker (in-process initially). No Kubernetes, no Redis, no message broker, no object storage. Alembic migrations applied as an explicit release step, never on container start.

Because the architecture has no synchronous dependency on the platform from CI, the free tier's weaknesses land only on the dashboard, which is the acceptable place for them.

---

## 13. Main technical risks and mitigations

| # | Risk | Impact | Mitigation |
|---|---|---|---|
| 1 | **Secret leakage from a misconfigured/compromised action** | Catastrophic (trust + legal) | Server-side entropy/prefix secret guard rejects the payload; Gitleaks `Secret` field never serialised; redaction fuzz tests; audit every rejection |
| 2 | **Scanner crash silently "fixes" findings** | Users believe they're secure | Per-scanner `status`; auto-close only on `complete` + default branch + rule still active |
| 3 | **Policy engine drift (TS vs Python)** | Gate and dashboard disagree — credibility loss | Shared conformance vectors in CI; UI shows "evaluated by `<version>`" |
| 4 | **Dedup fingerprint instability** | Inflated/vanishing findings, broken trends | Line-independent key; identity from symbol/package; explicitly documented residual break on path rename |
| 5 | **RLS gap or pooler/GUC misconfiguration** | Cross-tenant data exposure | Dual-layer authz; `app.current_user_id()` GUC pattern; parameterised cross-tenant test matrix in CI |
| 6 | **Semgrep/Trivy noise → alert fatigue → product abandoned** | No adoption | Advisory-first default, severity normalisation, `fixable`/`in_production_scope` filters, baseline diffing, curated explanations |
| 7 | **Free-tier DB pause / backend cold start** | Product appears broken | Async ingest, local gate, skeletons, documented paid upgrade path |
| 8 | **Scanner supply chain** (`uses: action@v1` tag hijack) | RCE in customer repo | Pin by SHA everywhere in docs and the wizard; signed releases; minimal action dependencies; publish SBOM for the action |
| 9 | **AI cost blowout or hallucinated fixes** | Budget/trust | Curated KB first, content-addressed cache, per-org budget, circuit breaker, human-gated drafts |
| 10 | **Prompt injection via scanned code** | Bad output | No tools, no execution, output sanitised and human-approved, untrusted content delimited |
| 11 | **Ingest abuse** (valid token, huge payloads) | DoS / cost | Scoped 15-min tokens, 2 MB cap, per-scanner caps, rate limits, 409 on content mismatch |
| 12 | **GitHub API/App quota and webhook volume** | Missed events | Only 4 webhook types; no `push`; idempotent handlers keyed on delivery id |
| 13 | **Action runtime cost on customer minutes** | Adoption friction | Single job, Trivy DB cache, path filters (`src/**`, `**/package-lock.json`), skip unchanged scanners |
| 14 | **ZAP/Prowler don't fit the file-scanning model** | Registry redesign later | `InputSelector`/scan-profile concept from day one, even if only file selectors are implemented |

---

## 14. Phased implementation roadmap

One module per task, per AGENTS.md §8. Each phase is independently shippable and testable.

**Phase 0 — Foundations (no product features)**
Repo split into `frontend/`, `backend/`, `action/`, `conformance/`, `docs/`. Lint/format/typecheck/CI skeleton, pre-commit, `.env.example`, ADR folder.
*Acceptance:* CI green on an empty app; `ruff`/`mypy`/`tsc`/`eslint` all enforced; no secrets in the repo; self-scan workflows (Gitleaks + Semgrep + Trivy + Checkov + zizmor) fail the build on secrets.

**Phase 1 — Auth & profiles** *(depends: 0)*
Supabase Auth integration, JWT verification via JWKS, `profiles`, session handling, login/callback/protected routes.
*Acceptance:* sign-in/out works; a forged or expired JWT is rejected with 401 by a test; no tokens in `localStorage` beyond the Supabase session; profile edit persists.

**Phase 2 — Tenancy, roles and RLS** *(depends: 1)*
`organisations`, `organisation_members`, personal-org creation on signup, role model, RLS policies + helper functions, audit of the dual-layer checks.
*Acceptance:* RLS matrix test passes for every table; cross-tenant read returns zero rows; role matrix enforced server-side and covered by tests; org switcher works.

**Phase 3 — Projects and repositories** *(depends: 2)*
`projects`, `repositories`, project CRUD, GitHub App installation flow, webhooks, repo-to-project assignment.
*Acceptance:* install → bind → assign is an end-to-end tested flow with signed `state`; uninstall stops ingest; App requests no write scopes (verified against the manifest in a test).

**Phase 4 — Scan action + scanner framework** *(depends: 0, can run parallel to 1–3)*
Action skeleton, OIDC token exchange, Gitleaks + Semgrep adapters, canonical schema, redaction, exit codes.
*Acceptance:* golden fixtures for both tools normalise correctly; redaction fuzz passes; action exits 1 on a planted secret in a fixture repo; no secret value appears in the outbound payload (asserted).

**Phase 5 — Ingestion, dedup, normalisation** *(depends: 3, 4)*
`/v1/ingest/*`, validation pipeline, secret guard, fingerprints, `findings`/`finding_occurrences`, lifecycle, severity normalisation.
*Acceptance:* end-to-end ingest from the real action into a seeded DB; idempotent retry; 409 on conflict; failed-scanner run does **not** close findings; secret guard rejects a planted leak with 422 and an audit entry; 1,000 findings ingest < 2 s.

**Phase 6 — Vulnerability management UI** *(depends: 5)*
Triage table, filters, finding detail, status changes via audited RPC, bulk actions.
*Acceptance:* filter by severity/scanner/status/`fixable`; status change writes `finding_events` + audit; virtualised list performs at 100k rows; Playwright covers triage.

**Phase 7 — Policies and CI gates** *(depends: 5)*
Policy DSL, TS and Python evaluators, conformance suite, policy editor, verdict history, SARIF upload.
*Acceptance:* conformance vectors pass in both implementations; blocking mode fails a real workflow; advisory mode never blocks; unavailable policy bundle forces advisory (tested).

**Phase 8 — Dashboards, reporting, audit logs** *(depends: 6, 7)*
Posture summary, trends, severity mix, per-project/repo breakdowns, CSV export, audit log viewer.
*Acceptance:* aggregates correct against seeded data (asserted); exports respect RLS; audit log immutable and admin-only.

**Phase 9 — AI assistant** *(depends: 6)*
Curated KB, provider adapter, cache, context allowlist, sanitiser, remediation drafts, budgets.
*Acceptance:* assistant disabled → all other flows pass (test); context builder emits no repo/org/secret fields (asserted); cache hit rate demonstrable; response sanitised; drafts require human approval.

**Phase 10 — Hardening & deployment** *(depends: all)*
Rate limits, retention jobs, CSP/headers, dependency review, threat-model doc, deployment runbook.
*Acceptance:* documented threat model; no high/critical findings in our own scan; retention job deletes raw payloads; deploy runbook reproducible from scratch.

---

## 15. Technology choices — rationale and limitations

| Choice | Why suitable | Limitation to accept |
|---|---|---|
| **Supabase Auth + Postgres** | One free service for auth + relational DB + RLS; RLS is a real second control; Postgres fits the relational, multi-tenant, aggregate-heavy workload | Free projects pause on inactivity; pooler + RLS needs the GUC pattern; not a great fit if we later need heavy analytics |
| **FastAPI** | Typed request/response, async ingest, OpenAPI for free, strong Pydantic validation story | Two evaluators (TS + Python) exist because of it; discipline needed to keep logic in services |
| **React + Vite + TanStack Query** | Static SPA is free to host and trivially cacheable; query cache removes Redux | All authz must be server-side; no SSR benefit (fine for a dashboard) |
| **Scan action in TypeScript** *(not in the stated stack)* | It must run as a GitHub Action; TS has first-class official toolkit support and is what the audience can audit | Adds a third language to maintain — but it's the correct boundary, and it's where redaction must live |
| **GitHub App** | Scoped, installable, revocable, per-org; webhooks without polling | No write access means no server-side PR comments; installation token lifecycle still needed for repo enumeration |
| **GitHub OIDC for ingest** | Zero long-lived secrets in customer repos; short-lived scoped tokens | Requires `id-token: write`; not available in every CI, needs the ingest-key fallback |
| **Local policy evaluation** | CI survives platform outages; free-tier compatible | Duplicate implementations → conformance suite is non-optional |
| **Postgres job queue** | No Redis/broker cost or ops | Weaker observability, no native scheduling UI; only suitable at MVP volume |
| **Single shared schema + RLS** *(rejected: schema- or DB-per-tenant)* | Simple migrations, cheap, one connection pool | Noisy-neighbour risk; a misconfigured policy is a fleet-wide issue → hence the test matrix |

---

## 16. Gaps and decisions needed before development

These are the points where the brief is silent or where the plan would change something. Each has a recommendation, but they need confirmation.

1. **Personal orgs for individuals** (§4). Recommendation: yes — uniform tenancy. *Changes the data model, so decide before Phase 2.*
2. **Policy evaluation location** (§8.2). Recommendation: local in the action, server records. This is the biggest architectural commitment in the plan.
3. **Backend as the only data path** (§2) — the SPA won't use PostgREST/`supabase-js` for data. Confirms that RLS is defence-in-depth, not the primary check.
4. **No source code to the LLM** in the MVP (§9.2). Recommendation: yes, with a user-initiated paste box as the escape hatch.
5. **AI provider** — no free-tier vendor in the catalog is a sound long-term commitment; recommending a provider-agnostic adapter and deferring the choice. If a named default is wanted now, its data-handling terms should be checked first.
6. **Supabase Pro (~$25/mo)** — free projects pause after inactivity, which will read as a broken product. Needs approval as the first recurring cost.
7. **Action distribution** — separate public repo `secureflow-ai/scan-action` (recommended: independent versioning, SHA-pinned, auditable, no monorepo history exposure) vs a subdirectory. Also: one repo for the platform, or a monorepo with all three apps?
8. **Finding scope** — default-branch-only mutates status; PR scans are ephemeral (§7.3). Confirm this matches the intended meaning of "open findings".
9. **No `push` webhook** in v1 (§5.1). Means no "scan coverage: this push was never scanned" reporting until later.
10. **Retention** — raw envelopes 30 days, findings indefinite, audit 12 months, prompts not stored. Confirm.
11. **Scan profiles** — ZAP and Prowler don't fit the file-scanning model (they need a live target and cloud credentials). Recommendation: introduce the scan-profile concept now so the registry doesn't need redesigning in Phase 11.
12. **Microsoft/GitLab support** — out of scope per the brief; the ingest contract is deliberately SCM-agnostic, so this stays cheap to add later.

---

## 17. Summary of recommended deviations from the brief

Four substantive additions, all in service of requirements already stated:

- **GitHub OIDC token exchange** instead of long-lived ingest keys — makes requirement 3 enforceable.
- **A server-side secret guard** rather than trusting client-side redaction — makes requirements 2 and 3 invariants rather than promises.
- **Local policy evaluation plus a shared conformance suite** — makes requirement 6 real and free-tier hosting viable.
- **Personal organisations** to collapse individual and team tenancy into one tested authorisation path — makes requirement 5 uniformly testable.

No files other than this document were created or modified, no packages installed, no tables or migrations created, and no external services connected.
