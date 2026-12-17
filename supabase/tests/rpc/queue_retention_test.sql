-- Phase 10: dispatch outcome state machine + retention sweep.
begin;
create extension if not exists pgtap with schema extensions;
select plan(8);

insert into auth.users (id, email, aud, role, created_at, updated_at) values
  ('11111111-1111-4111-8111-111111111111', 'owner@example.test', 'authenticated', 'authenticated', now(), now());

insert into public.organisations (id, name, slug, created_by) values
  ('10000000-0000-4000-8000-000000000001', 'Org A', 'org-a', '11111111-1111-4111-8111-111111111111');

insert into public.organisation_members (org_id, user_id, role, status) values
  ('10000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'owner', 'active');

-- One expired (>1 day) and one fresh install state.
insert into public.github_install_states (state_hash, org_id, actor_id, expires_at) values
  (repeat('a', 43), '10000000-0000-4000-8000-000000000001',
   '11111111-1111-4111-8111-111111111111', now() - interval '2 days'),
  (repeat('b', 43), '10000000-0000-4000-8000-000000000001',
   '11111111-1111-4111-8111-111111111111', now() + interval '1 hour');

insert into public.webhook_deliveries (delivery_id, event, payload, received_at) values
  ('old-delivery', 'push', '{}'::jsonb, now() - interval '31 days'),
  ('fresh-delivery', 'push', '{}'::jsonb, now());

-- Clients can never run retention or record outcomes.
select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}', true);
set local role authenticated;
select throws_ok(
  format($q$select public.retention_sweep()$q$),
  '42501', null, 'authenticated cannot run retention_sweep');
select throws_ok(
  format($q$select public.record_dispatch_outcome('succeeded')$q$),
  '42501', null, 'authenticated cannot record dispatch outcomes');
reset role;

-- Service role: sweep purges only expired rows.
set local role service_role;
select is((public.retention_sweep() ->> 'install_states_purged')::integer, 1,
  'one expired install state purged');
select is((public.retention_sweep() ->> 'webhook_deliveries_purged')::integer, 0,
  'second sweep purges nothing else');
select public.record_dispatch_outcome('failed', 42, 'boom');
select public.record_dispatch_outcome('succeeded', 43, null);
reset role;

select is(
  (select dispatch_status from app.queue_dispatch where id),
  'idle', 'success returns dispatch to idle');
select is(
  (select consecutive_failures from app.queue_dispatch where id),
  0, 'success resets consecutive failures');
select is(
  (select count(*) from public.github_install_states),
  1::bigint, 'fresh install state survives the sweep');
select is(
  (select count(*) from public.webhook_deliveries),
  1::bigint, 'fresh webhook delivery survives the sweep');

select finish();
rollback;
