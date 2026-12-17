-- Phase 10: queue dispatch state + retention. pg_cron calls app.tick_queue()
-- every 30 s in deployed environments (see docs/operations.md); the dispatch
-- state machine itself needs no pgmq/pg_net dependency to be correct and is
-- fully testable here. queue-worker / admin-maintenance Edge Functions are
-- the only callers (service role).

create table app.queue_dispatch (
  id boolean primary key default true check (id),
  dispatch_status text not null default 'idle'
    check (dispatch_status in ('idle', 'pending', 'failed', 'timed_out', 'halted')),
  last_attempt_at timestamptz,
  last_request_id bigint,
  consecutive_failures integer not null default 0 check (consecutive_failures >= 0),
  next_attempt_at timestamptz,
  worker_lease_until timestamptz,
  last_error text,
  updated_at timestamptz not null default now()
);

insert into app.queue_dispatch (id) values (true);

alter table app.queue_dispatch enable row level security;
revoke all on table app.queue_dispatch from public, anon, authenticated;
grant select, insert, update, delete on table app.queue_dispatch to service_role;

-- Record the outcome of one dispatch attempt. Backoff: 30s * 2^failures,
-- capped at 30 minutes; five consecutive failures halt dispatch.
create or replace function app.record_dispatch_outcome(
  p_status text, p_request_id bigint default null, p_error text default null
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_failures integer;
begin
  if p_status not in ('succeeded', 'failed', 'timed_out') then
    raise exception 'invalid dispatch outcome' using errcode = '23514';
  end if;
  select consecutive_failures into v_failures from app.queue_dispatch where id;
  if p_status = 'succeeded' then
    update app.queue_dispatch
      set dispatch_status = 'idle', last_attempt_at = now(),
          last_request_id = coalesce(p_request_id, last_request_id),
          consecutive_failures = 0, next_attempt_at = null,
          worker_lease_until = null, last_error = null, updated_at = now()
      where id;
  else
    v_failures := v_failures + 1;
    update app.queue_dispatch
      set dispatch_status = case when v_failures >= 5 then 'halted' else p_status end,
          last_attempt_at = now(),
          last_request_id = coalesce(p_request_id, last_request_id),
          consecutive_failures = v_failures,
          next_attempt_at = now() + make_interval(
            secs => least(1800, 30 * power(2, v_failures - 1)::integer)),
          worker_lease_until = null,
          last_error = left(p_error, 500), updated_at = now()
      where id;
  end if;
end;
$$;

revoke all on function app.record_dispatch_outcome(text, bigint, text) from public, anon, authenticated;
grant execute on function app.record_dispatch_outcome(text, bigint, text) to service_role;

-- Retention: expired single-use install states older than a day (states live
-- 10 minutes) and webhook deliveries older than 30 days. Returns counts.
create or replace function app.retention_sweep() returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_states integer;
  v_deliveries integer;
begin
  delete from public.github_install_states
    where expires_at < now() - interval '1 day';
  get diagnostics v_states = row_count;

  delete from public.webhook_deliveries
    where received_at < now() - interval '30 days';
  get diagnostics v_deliveries = row_count;

  return jsonb_build_object(
    'install_states_purged', v_states,
    'webhook_deliveries_purged', v_deliveries);
end;
$$;

revoke all on function app.retention_sweep() from public, anon, authenticated;
grant execute on function app.retention_sweep() to service_role;

-- PostgREST only exposes `public`, so the worker calls service-role-only
-- wrappers (same pattern as public.ingest_scan_batch). Clients can never
-- execute these: revoked from public/anon/authenticated.
create or replace function public.retention_sweep() returns jsonb
language sql security definer set search_path = ''
as $$ select app.retention_sweep() $$;

revoke all on function public.retention_sweep() from public, anon, authenticated;
grant execute on function public.retention_sweep() to service_role;

create or replace function public.record_dispatch_outcome(
  p_status text, p_request_id bigint default null, p_error text default null
) returns void
language sql security definer set search_path = ''
as $$ select app.record_dispatch_outcome(p_status, p_request_id, p_error) $$;

revoke all on function public.record_dispatch_outcome(text, bigint, text)
  from public, anon, authenticated;
grant execute on function public.record_dispatch_outcome(text, bigint, text) to service_role;

create or replace function public.queue_dispatch_status() returns jsonb
language sql security definer set search_path = ''
as $$ select to_jsonb(q.*) from app.queue_dispatch q where q.id $$;

revoke all on function public.queue_dispatch_status() from public, anon, authenticated;
grant execute on function public.queue_dispatch_status() to service_role;
