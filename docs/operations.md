# Operations & deployment (Phase 10)

## Edge Functions and secrets

Nine functions are declared in `supabase/config.toml` (`EXPECTED_FUNCTIONS`
in `scripts/lib/supabase-config.mjs`): `ingest-token`, `ingest-scan`,
`github-webhook`, `github-install`, `github-install-callback`,
`queue-worker`, `admin-maintenance`, `ai-assist`, `org-membership`.

| Function | verify_jwt | Auth | Service role |
| --- | --- | --- | --- |
| ingest-token | false | GitHub OIDC (RS256) | no |
| ingest-scan | false | scoped ingest JWT | yes |
| github-webhook | false | HMAC-SHA256 signature | yes |
| github-install / -callback | false | GitHub App handshake / signed state | yes |
| queue-worker | false | `QUEUE_WORKER_SECRET` bearer (`_shared/auth.ts`) | yes |
| admin-maintenance | false | `ADMIN_MAINTENANCE_SECRET` bearer | yes |
| ai-assist | true | caller JWT, RLS-scoped reads | **never** (§9) |
| org-membership | true | caller JWT | yes |

Required env: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`,
`GITHUB_WEBHOOK_SECRET`, GitHub App slug + private key, `INGEST_JWT_SECRET`,
`QUEUE_WORKER_SECRET`, `ADMIN_MAINTENANCE_SECRET`. Optional AI provider:
`AI_API_KEY`, `AI_BASE_URL`, `AI_MODEL` (without them `ai-assist` returns
deterministic local explanations).

## Queue dispatch & retention

- `app.queue_dispatch` is the single-row dispatch state machine. Outcomes are
  recorded via the service-role-only `public.record_dispatch_outcome()`
  (backoff 30 s × 2^n capped at 30 min; halted after 5 consecutive failures).
- `queue-worker` runs one unit of work per invocation (retention sweep, then
  records success/failure). Drive it every 30 s from pg_cron + pg_net in the
  deployed project, e.g. an `http_post` to the function URL with the
  `QUEUE_WORKER_SECRET` bearer header. Point `dispatch_status` at
  `admin-maintenance` (action `dispatch_status`) to inspect state.
- `app.retention_sweep()` (service-role only) purges install states expired
  by more than a day and webhook deliveries older than 30 days.

## Deploy checklist

1. `supabase db push` (migrations incl. Phase 10) and `supabase functions deploy`.
2. Set every secret above with `supabase secrets set`; never commit them.
3. Register the GitHub App webhook URL and subscribe to `installation`,
   `installation_repositories`, `repository` events.
4. Create the pg_cron entry that POSTs to `queue-worker` every 30 s.
5. Run `npm run check` in CI (typecheck, lint, unit + Deno tests, pgTAP)
   before promoting.
