-- Phase 2 P2.6/P2.7: cross-tenant isolation matrix.
-- Two users in two organisations must never read each other's rows,
-- and anon must see nothing. Runs under authenticated with real RLS.
begin;
create extension if not exists pgtap with schema extensions;
select plan(14);

insert into auth.users (id, email, aud, role, created_at, updated_at)
values
  ('11111111-1111-4111-8111-111111111111', 'a@example.test', 'authenticated', 'authenticated', now(), now()),
  ('22222222-2222-4222-8222-222222222222', 'b@example.test', 'authenticated', 'authenticated', now(), now());

insert into public.profiles (id, display_name) values
  ('11111111-1111-4111-8111-111111111111', 'A'),
  ('22222222-2222-4222-8222-222222222222', 'B');

insert into public.organisations (id, name, slug, is_personal, created_by) values
  ('10000000-0000-4000-8000-000000000001', 'Org A', 'org-a', false, '11111111-1111-4111-8111-111111111111'),
  ('20000000-0000-4000-8000-000000000002', 'Org B', 'org-b', false, '22222222-2222-4222-8222-222222222222');

insert into public.organisation_members (org_id, user_id, role, status) values
  ('10000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'owner', 'active'),
  ('20000000-0000-4000-8000-000000000002', '22222222-2222-4222-8222-222222222222', 'owner', 'active');

insert into public.audit_logs (org_id, actor_type, actor_id, action, target_type, target_id) values
  ('10000000-0000-4000-8000-000000000001', 'user', '11111111-1111-4111-8111-111111111111', 'organisation.created', 'organisation', '10000000-0000-4000-8000-000000000001');

select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}', true);
set local role authenticated;
select is((select count(*) from public.profiles), 1::bigint, 'user A sees only own profile');
select is((select count(*) from public.organisations), 1::bigint, 'user A sees only own organisation');
select is((select count(*) from public.organisation_members), 1::bigint, 'user A sees only own membership row');
select is((select count(*) from public.organisations where id = '20000000-0000-4000-8000-000000000002'), 0::bigint, 'user A cannot see user B organisation by id');
select is((select count(*) from public.organisation_members where user_id = '22222222-2222-4222-8222-222222222222'), 0::bigint, 'user A cannot see user B membership');
select is((select count(*) from public.audit_logs), 1::bigint, 'user A sees own organisation audit row');

select set_config('request.jwt.claims', '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}', true);
select is((select count(*) from public.profiles), 1::bigint, 'user B sees only own profile');
select is((select count(*) from public.organisations), 1::bigint, 'user B sees only own organisation');
select is((select count(*) from public.organisation_members), 1::bigint, 'user B sees only own membership row');
select is((select count(*) from public.organisations where id = '10000000-0000-4000-8000-000000000001'), 0::bigint, 'user B cannot see user A organisation by id');
select is((select count(*) from public.organisation_members where user_id = '11111111-1111-4111-8111-111111111111'), 0::bigint, 'user B cannot see user A membership');
select is((select count(*) from public.audit_logs), 0::bigint, 'user B sees no audit rows of user A organisation');

reset role;
set local role anon;
select throws_ok($q$ select count(*) from public.profiles $q$, 'permission denied for table profiles', 'anon is denied profiles');
select throws_ok($q$ select count(*) from public.organisations $q$, 'permission denied for table organisations', 'anon is denied organisations');
reset role;

select * from finish();
rollback;
