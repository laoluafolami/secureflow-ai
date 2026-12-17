-- Phase 3: projects/repositories/github_installations RLS + project RPCs.
begin;
create extension if not exists pgtap with schema extensions;
select plan(19);

insert into auth.users (id, email, aud, role, created_at, updated_at) values
  ('11111111-1111-4111-8111-111111111111', 'owner@example.test', 'authenticated', 'authenticated', now(), now()),
  ('22222222-2222-4222-8222-222222222222', 'viewer@example.test', 'authenticated', 'authenticated', now(), now()),
  ('33333333-3333-4333-8333-333333333333', 'outsider@example.test', 'authenticated', 'authenticated', now(), now());

insert into public.organisations (id, name, slug, created_by) values
  ('10000000-0000-4000-8000-000000000001', 'Org A', 'org-a', '11111111-1111-4111-8111-111111111111'),
  ('20000000-0000-4000-8000-000000000002', 'Org B', 'org-b', '33333333-3333-4333-8333-333333333333');

insert into public.organisation_members (org_id, user_id, role, status) values
  ('10000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'owner', 'active'),
  ('10000000-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', 'viewer', 'active'),
  ('20000000-0000-4000-8000-000000000002', '33333333-3333-4333-8333-333333333333', 'owner', 'active');

insert into public.github_installations
  (id, installation_id, account_login, account_id, account_type, org_id)
values
  ('a0000000-0000-4000-8000-000000000001', 9001, 'acme', 42, 'Organization',
   '10000000-0000-4000-8000-000000000001');

insert into public.projects (id, org_id, name, slug, created_by) values
  ('b0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001',
   'Seed Project', 'seed-project', '11111111-1111-4111-8111-111111111111');

insert into public.repositories (project_id, github_repo_id, full_name, installation_id)
values
  ('b0000000-0000-4000-8000-000000000001', 7001, 'acme/web',
   'a0000000-0000-4000-8000-000000000001');

select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}', true);
set local role authenticated;
select is((select count(*) from public.projects), 1::bigint, 'owner sees project');
select is((select count(*) from public.repositories), 1::bigint, 'owner sees repository');
select is((select count(*) from public.github_installations), 1::bigint, 'owner sees installation');
select ok((select public.create_project('10000000-0000-4000-8000-000000000001', 'My App!') is not null), 'owner creates project');
select is((select slug from public.projects where name = 'My App!'), 'my-app', 'slug derived from name');
select ok((select public.create_project('10000000-0000-4000-8000-000000000001', 'My App!') is not null), 'owner creates second project');
select is((select slug from public.projects where name = 'My App!' and slug = 'my-app-2'), 'my-app-2', 'duplicate slug suffixed');
select throws_ok(
  $q$ select public.create_project('20000000-0000-4000-8000-000000000002', 'Nope') $q$,
  'active admin membership required', 'owner of A cannot create project in B');
select throws_ok(
  $q$ insert into public.projects (org_id, name, slug) values ('10000000-0000-4000-8000-000000000001','Direct','direct') $q$,
  'permission denied for table projects', 'direct client insert into projects denied');

select set_config('request.jwt.claims', '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}', true);
select is((select count(*) from public.projects), 3::bigint, 'viewer sees organisation projects');
select is((select count(*) from public.repositories), 1::bigint, 'viewer sees repository');
select is((select count(*) from public.github_installations), 0::bigint, 'viewer cannot see installations (admin only)');
select throws_ok(
  $q$ select public.create_project('10000000-0000-4000-8000-000000000001', 'Viewer Proj') $q$,
  'active admin membership required', 'viewer cannot create project');
select throws_ok(
  $q$ select public.archive_project('b0000000-0000-4000-8000-000000000001') $q$,
  'active admin membership required', 'viewer cannot archive project');

select set_config('request.jwt.claims', '{"sub":"33333333-3333-4333-8333-333333333333","role":"authenticated"}', true);
select is((select count(*) from public.projects), 0::bigint, 'outsider sees no projects of A');
select is((select count(*) from public.repositories), 0::bigint, 'outsider sees no repositories of A');
select is((select count(*) from public.github_installations), 0::bigint, 'outsider sees no installations of A');

select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}', true);
select is((select public.archive_project('b0000000-0000-4000-8000-000000000001')), true, 'owner archives project');
select is((select public.archive_project('b0000000-0000-4000-8000-000000000001')), false, 'second archive is a no-op');
reset role;

select * from finish();
rollback;
