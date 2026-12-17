-- Phase 2 P2.3: append-only audit log.
--
-- Rows are written only by SECURITY DEFINER provisioning/admin RPCs (and, in
-- later phases, server-side functions). Clients hold SELECT only, and only
-- admin+ members of the row's organisation can read it. There are no client
-- INSERT/UPDATE/DELETE grants and no write policies, so the log is
-- append-only from every client role's point of view.

create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null
    references public.organisations (id) on delete restrict,
  actor_type text not null
    check (actor_type in ('user', 'system', 'service_role')),
  actor_id uuid,
  action text not null check (char_length(btrim(action)) between 1 and 120),
  target_type text not null check (char_length(btrim(target_type)) between 1 and 120),
  target_id uuid,
  ip inet,
  user_agent text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index audit_logs_org_created_idx
  on public.audit_logs (org_id, created_at desc);

revoke all on table public.audit_logs from public, anon, authenticated;
grant select on table public.audit_logs to authenticated;

alter table public.audit_logs enable row level security;

create policy audit_logs_select_admin
  on public.audit_logs
  for select
  to authenticated
  using (
    app.is_member(org_id, 'admin')
    and exists (
      select 1
        from public.organisations o
       where o.id = org_id
         and o.deleted_at is null
    )
  );
