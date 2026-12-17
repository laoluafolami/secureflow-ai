-- Phase 4 (architecture v3.2 §9.3): OIDC token-exchange replay guard and
-- per-repository rate-limit log for the ingest-token Edge Function.
--
-- Both tables live in public (app is not PostgREST-exposed) with RLS enabled,
-- client grants revoked, and explicit deny-all policies. Only the service
-- role (used by the Edge Function via PostgREST) can read or write them.

create table public.oidc_replay (
  replay_key text primary key
    check (char_length(replay_key) between 1 and 256),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index oidc_replay_expires_idx on public.oidc_replay (expires_at);

alter table public.oidc_replay enable row level security;

create policy oidc_replay_no_client_access
  on public.oidc_replay to authenticated
  using (false) with check (false);

create table public.oidc_token_exchanges (
  id uuid primary key default gen_random_uuid(),
  github_repo_id bigint not null,
  created_at timestamptz not null default now()
);

create index oidc_token_exchanges_repo_idx
  on public.oidc_token_exchanges (github_repo_id, created_at);

alter table public.oidc_token_exchanges enable row level security;

create policy oidc_token_exchanges_no_client_access
  on public.oidc_token_exchanges to authenticated
  using (false) with check (false);

revoke all on table public.oidc_replay from public, anon, authenticated;
revoke all on table public.oidc_token_exchanges from public, anon, authenticated;
