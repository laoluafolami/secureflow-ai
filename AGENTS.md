# SecureFlow AI — Project Instructions

## 1. Project Overview

SecureFlow AI is a web-based, AI-assisted DevSecOps security platform.

It serves:
- Individual software developers.
- Software development teams.
- Organisations managing multiple repositories.

The platform integrates automated security scanning into GitHub Actions and provides a central dashboard for vulnerability management, security reporting and AI-assisted remediation guidance.

## 2. Development Principles

- Build a real, functional application, not a static UI prototype.
- Work incrementally, one approved module at a time.
- Explain significant implementation decisions.
- Use maintainable, modular and well-structured code.
- Write tests for new functionality.
- Never claim that a feature works without testing it.
- Do not skip setup steps or silently assume dependencies exist.
- Do not replace working functionality without a clear reason.
- Ask before making major architectural changes.

## 3. Approved Technology Direction

Frontend:
- React
- TypeScript
- Vite
- Hosted on Netlify as a static site

Backend:
- Supabase Edge Functions (TypeScript / Deno)
- PostgreSQL functions and RPCs for privileged or data-intensive logic
- No separate always-on server, container platform or second backend runtime
- Netlify Functions must not be used for application logic

Authentication and database:
- Supabase Auth
- Supabase PostgreSQL
- PostgreSQL Row Level Security (RLS)

Background processing:
- Supabase Queues (pgmq)
- Supabase Cron (pg_cron) with pg_net for dispatch — one entry point, `app.tick_queue()`, every 30 s
- Short-running Edge Functions as queue consumers

Source control and automation:
- GitHub
- GitHub App
- GitHub Actions

Language:
- TypeScript throughout (frontend, Edge Functions, GitHub Action, shared modules)
- SQL for database logic

Security scanning tools:

Initial MVP:
- Gitleaks — secrets detection
- Semgrep — static application security testing
- Trivy — dependency, filesystem and container scanning
- Checkov — Infrastructure as Code scanning

Planned extensions:
- OWASP ZAP — dynamic application security testing
- Syft — Software Bill of Materials
- zizmor — GitHub Actions security analysis
- OSV-Scanner — additional dependency vulnerability intelligence
- Prowler — cloud security posture assessment

New scanners must be integrated through a modular scanner architecture.

Do not install all planned scanners during initial setup.

## 4. Security Architecture

- Security scanners must execute in the customer's GitHub Actions environment.
- Do not send entire customer repositories to SecureFlow AI.
- Only transmit the minimum necessary structured scan results.
- Redact secrets and sensitive information before transmitting results.
- Never commit API keys, passwords, access tokens or credentials.
- Use environment variables and secure secret management.
- Use least-privilege GitHub permissions.
- Enforce organisation and project data isolation.
- Implement and test Supabase Row Level Security.
- Never rely on frontend checks alone for access control.
- Validate all backend inputs.
- Record important security and administrative activities.
- Treat Row Level Security as a primary access control layer, not a secondary safeguard.
- Enable RLS on every table in the same migration that creates it, and test it.
- Never expose the Supabase service-role key to the frontend. It may be used by exactly five Edge Functions: `ingest-scan`, `github-webhook`, `queue-worker`, `admin-maintenance`, `org-membership`.
- `ingest-token` and `ai-assist` must never use the service-role key; the AI assistant acts only with the caller's identity.
- Exactly seven Edge Functions exist: `ingest-token`, `ingest-scan`, `github-webhook`, `queue-worker`, `ai-assist`, `org-membership`, `admin-maintenance`. Adding an eighth requires written justification, and CI asserts the count.
- Platform JWT verification is disabled for `ingest-token`, `ingest-scan`, `github-webhook`, `queue-worker` and `admin-maintenance`; each must reject unauthenticated calls itself, as its first statement, through the shared `_shared/auth.ts` guard. `ai-assist` and `org-membership` keep `verify_jwt = true`.
- Every SECURITY DEFINER function must verify tenant membership itself, because it bypasses RLS.
- Every SECURITY DEFINER function also pins `set search_path = ''` and has `execute` revoked from `public` and `anon`.
- `USING (true)` is banned outside an enumerated allowlist of public reference tables, and every view sets `security_invoker = on`.
- CI asserts that every `public` table has RLS enabled and at least one policy, every view is invoker-safe, and `anon` holds no table privileges.
- The cross-tenant pgTAP matrix, the redaction fuzz test and the ingest CPU test are release blockers.
- Keep Edge Function work within the platform CPU and memory limits; move data-intensive work into PostgreSQL.
- Batch scan-result ingestion: the hard cap is 250 findings per HTTP request in total across all scanners, and no request is ever assumed to carry a whole scan.
- A scan or scanner is `complete` only when every expected batch arrived and the declared finding counts reconcile; auto-close of findings requires `complete`, so a dropped batch can never read as "fixed".
- The server re-runs redaction and the secret guard independently of the action, and rejects a batch with `422` plus an audit entry rather than trusting the runner.
- The policy gate is evaluated locally in the customer's workflow — exit `0` pass, `1` policy failure, `2` scanner error — so it survives a platform outage; advisory mode never blocks.
- Do not introduce another paid hosting provider or a second backend runtime without explicit approval.
- A Netlify preview deployment must never point at the production Supabase project.

## 5. AI Security Assistant

AI is an assistance layer, not a replacement for security scanners.

The scanners detect vulnerabilities.
The policy engine determines whether security requirements are met.
AI explains findings and suggests remediation.

Security scanning and policy enforcement must continue to work if the AI service is unavailable.

AI-generated remediation must be reviewed and tested before being applied.

No source code and no organisation, repository or author identifiers are sent to the AI provider; only rule metadata and a truncated message.

## 6. Product Modules

Build these modules progressively:

1. Authentication and user profiles.
2. Individual developer onboarding.
3. Organisation creation and membership.
4. Organisation roles and permissions.
5. GitHub account and repository integration.
6. Project management.
7. Security scanning workflows.
8. Scan-result ingestion and normalisation.
9. Vulnerability management.
10. Security policies and CI/CD gates.
11. AI security assistant.
12. Security dashboards and reporting.
13. Audit logs.
14. Testing and deployment.

The module list above defines **what the product must do** — the feature scope. It is not a build sequence, and its numbering is not a dependency order.

The build order and acceptance criteria are **Phase 0–10 in `docs/archive/architecture-review-v3.2.md` §18**, which is the authoritative implementation sequence. Phase 0 foundations land first, and queue work (Phase 10) follows ingestion (Phase 5) because its cost properties need measured data. A module may span several phases, and a phase may serve several modules.

## 7. Database Direction

The initial database design should consider:

- profiles
- organisations
- organisation_members
- github_installations
- projects
- repositories
- scans
- findings
- finding_occurrences
- finding_events
- scan_scanners
- policy_evaluations
- scan_artifacts
- ingest_tokens
- remediation_tasks
- security_policies
- audit_logs

Sensitive tables and helper functions belong in a non-API-exposed `app` schema. Async work uses Supabase Queues (pgmq) rather than a hand-rolled jobs table.

Queue dispatch runs from pg_cron, through one entry point (`app.tick_queue()`), which reconciles the previous dispatch and then calls the single `pg_net` wrapper (`app.dispatch_worker()`), and must be failure-safe:

- Demand comes only from `pgmq.metrics()` queue depth. No producer writes to `app.queue_dispatch`, and no dispatch flag is stored anywhere.
- `app.queue_dispatch` has exactly these columns: `dispatch_status` (`idle` | `pending` | `failed` | `timed_out` | `halted`), `last_attempt_at`, `last_request_id`, `consecutive_failures`, `next_attempt_at`, `worker_lease_until`, `last_error`.
- `pending` is written before the POST and is the in-flight gate: nothing is dispatched again until reconciliation resolves it against `net._http_response`. Retries use exponential backoff and never lose queued work.
- The `pgmq` visibility timeout is 180 s, longer than the worker's 90 s wall budget (platform hard limit: 150 s on Free). A job that needs more than that is split into smaller messages, never given a longer timeout.
- The worker writes exactly one column of `queue_dispatch`: `worker_lease_until`, set to now + 120 s and refreshed at 45 s. It never sets `dispatch_status`, `last_attempt_at`, `next_attempt_at` or `last_request_id`. Duplicate processing is prevented by the visibility timeout plus `app.task_claims`, not by the lease.
- All four gates must be open before a dispatch: demand (`pgmq.metrics()` depth > 0), in-flight (`dispatch_status <> 'pending'`), backoff (`next_attempt_at <= now()`) and lease (`worker_lease_until` null or expired). Reconciliation runs first on every tick with a 20 s grace window, shorter than the 30 s tick.
- A 4xx from the worker, or eight consecutive dispatch failures, moves the row to `halted` with an audit entry; only an operator running `app.reset_dispatch()` clears it, because retrying a bad dispatch token cannot help.
- The worker acknowledges `202` and then processes under `EdgeRuntime.waitUntil()`, falling back to synchronous processing when that is unavailable. It reads at most 10 messages, stops reading at 75 s and exits by 90 s; after five attempts (`read_ct`) a message is archived with its error, never deleted.
- Queued work is the source of truth, never the dispatch.

Note that pg_net is documented by Supabase as beta and its signatures may change, so all HTTP dispatch goes through the single wrapper and its API is asserted in CI.

Design relationships and access policies carefully before creating migrations.

## 8. Working Rules for the Coding Agent

Before implementing a feature:

1. Inspect the existing project.
2. Explain the proposed implementation.
3. Identify the files to create or modify.
4. Identify dependencies and security implications.
5. Wait for approval before major implementation work.

After implementing a feature:

1. Explain what changed.
2. List the files created or modified.
3. Run relevant tests.
4. Report test results honestly.
5. Explain any remaining limitations.

Do not build multiple major modules in one task.

New backend work must be measured against the Edge Function CPU budget (2 seconds per invocation, not adjustable by plan tier) before it is considered complete.

Do not invent credentials, environment variables or external service configuration.

Do not deploy, delete data, change production settings or perform irreversible actions without explicit approval.

## 9. Cost Management

Prefer open-source tools and free service tiers.

Do not introduce paid services without discussing the cost and obtaining approval.

Avoid unnecessary cloud infrastructure and duplicated scanning tools.

Supabase Free projects pause after a period of inactivity. A daily database health check runs in GitHub Actions using only the publishable key (`sb_publishable_...`) sent in the `apikey` header — never as an `Authorization: Bearer` token, and never the secret key. It performs a read-only query, must not create dummy records, must not use service-role credentials, and reports timestamp, project identifier and result with retries. It must be triggerable manually by an administrator, and its schedule must be verifiable (`gh workflow list --all`), since GitHub disables scheduled workflows after 60 days of repository inactivity.

An anonymous-callable health endpoint must not expose tenant data, and the `anon` role must hold no privileges on application tables.

That endpoint is `public.health()`: `security invoker`, no table access, `revoke all from public`, returning only `{ok, db_time, schema_version}`. The workflow is `.github/workflows/db-health.yml` and reads the repository secrets `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`; the `anon`-privilege rule is asserted in CI, not assumed.

Health monitoring mitigates but does not guarantee prevention of Free-plan pausing. The only guaranteed fix is a paid plan.

## 10. Immediate Instruction

Revision 3.2 (`docs/archive/architecture-review-v3.2.md`) is the approved architecture baseline, and the first task — reviewing it and producing an implementation plan — is complete. Work proceeds from Phase 0 of that document, in the order given there.

For every phase beyond Phase 0, the original restraint still applies:

- Do not generate application code for unapproved phases.
- Do not install application dependencies.
- Do not create database tables.
- Do not make external service connections.

Phase 0 preparation and implementation are permitted without a further architecture approval, subject to the rules in §8: explain the proposed implementation, list the files and dependencies, state the security implications, wait for approval before major work, then run the relevant tests and report the results honestly.
