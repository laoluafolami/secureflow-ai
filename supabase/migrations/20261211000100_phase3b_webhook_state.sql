-- Phase 3b: GitHub App install state + webhook delivery log
-- Tables live in `public` so Edge Functions can reach them via PostgREST
-- under the service role. RLS is enabled with no client policies and all
-- grants revoked from client roles: only service_role (which bypasses RLS)
-- can read or write them.
begin;

create table public.github_install_states (
  id uuid primary key default gen_random_uuid(),
  state_hash text not null unique,
  org_id uuid not null references public.organisations (id) on delete restrict,
  actor_id uuid not null references auth.users (id) on delete restrict,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now(),
  check (char_length(state_hash) between 43 and 128)
);

create table public.webhook_deliveries (
  delivery_id text primary key,
  event text not null,
  action text,
  payload jsonb not null default '{}'::jsonb,
  received_at timestamptz not null default now()
);

alter table public.github_install_states enable row level security;
alter table public.webhook_deliveries enable row level security;
-- Explicit deny-all policies for client roles (service_role bypasses RLS);
-- grants are also revoked below as defence in depth. The posture test
-- requires every RLS-enabled table to carry at least one policy.
create policy github_install_states_no_client_access
  on public.github_install_states to authenticated
  using (false) with check (false);
create policy webhook_deliveries_no_client_access
  on public.webhook_deliveries to authenticated
  using (false) with check (false);

revoke all on table public.github_install_states from public, anon, authenticated;
revoke all on table public.webhook_deliveries from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all on table public.github_install_states to service_role;
    grant all on table public.webhook_deliveries to service_role;
  end if;
end $$;

commit;
