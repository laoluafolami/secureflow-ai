-- Phase 5: app.ingest_scan_batch ingestion, reconciliation, lifecycle
-- (§10.1/§10.3/§10.4). Called as service_role through the public wrapper.
begin;
create extension if not exists pgtap with schema extensions;
select plan(24);

insert into auth.users (id, email, aud, role, created_at, updated_at) values
  ('11111111-1111-4111-8111-111111111111', 'owner@example.test', 'authenticated', 'authenticated', now(), now()),
  ('33333333-3333-4333-8333-333333333333', 'outsider@example.test', 'authenticated', 'authenticated', now(), now());

insert into public.organisations (id, name, slug, created_by) values
  ('10000000-0000-4000-8000-000000000001', 'Org A', 'org-a', '11111111-1111-4111-8111-111111111111');

insert into public.organisation_members (org_id, user_id, role, status) values
  ('10000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'owner', 'active');

insert into public.projects (id, org_id, name, slug, created_by) values
  ('b0000000-0000-4000-8000-000000000001',
   '10000000-0000-4000-8000-000000000001', 'Seed Project', 'seed-project',
   '11111111-1111-4111-8111-111111111111');

insert into public.repositories (id, project_id, github_repo_id, full_name, default_branch)
values
  ('c0000000-0000-4000-8000-000000000001',
   'b0000000-0000-4000-8000-000000000001', 7001, 'acme/web', 'main');

-- Batch factory inline: jsonb_build_object keeps each call explicit.
-- Scan 1: default-branch push, one gitleaks finding -> complete, open.
set local role service_role;
select is(
  (public.ingest_scan_batch(jsonb_build_object(
    'org_id', '10000000-0000-4000-8000-000000000001',
    'project_id', 'b0000000-0000-4000-8000-000000000001',
    'repository_id', 'c0000000-0000-4000-8000-000000000001',
    'external_id', 'run-1', 'commit_sha', repeat('a', 40),
    'ref', 'refs/heads/main', 'event', 'push', 'is_pr', false,
    'started_at', '2026-12-11T10:00:00Z', 'completed_at', '2026-12-11T10:01:00Z',
    'action_version', '0.1.0', 'batches_expected', 1, 'batch_index', 0,
    'findings', '[{"scanner_id":"gitleaks","category":"secret","rule_id":"aws-access-key","severity":"critical","raw_severity":null,"severity_reason":"cloud credential","path":"src/config.ts","start_line":12,"end_line":12,"message":"possible key","identity_key":"aws-access-key:src/config.ts:AKIAEXAMPLE","fixable":false,"package_ecosystem":null,"package_name":null,"package_version":null,"references":[]}]'::jsonb,
    'scanners', '[{"scanner_id":"gitleaks","status":"complete","tool_version":"8.28.0","config_hash":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","truncated":false,"declared_finding_count":1}]'::jsonb
  )) ->> 'status'),
  'complete', 'scan 1 completes');

select is((select count(*) from public.scans), 1::bigint, 'one scan row');
select is((select count(*) from public.findings), 1::bigint, 'one finding');
select is((select status from public.findings), 'open', 'new finding is open');
select is((select count(*) from public.finding_occurrences), 1::bigint, 'one occurrence');
select is(
  (select received_count from public.scan_scanners), 1,
  'scanner received count reconciled');

-- Identical redelivery is idempotent (§3.3 duplicate -> 200 path).
select is(
  (public.ingest_scan_batch(jsonb_build_object(
    'org_id', '10000000-0000-4000-8000-000000000001',
    'project_id', 'b0000000-0000-4000-8000-000000000001',
    'repository_id', 'c0000000-0000-4000-8000-000000000001',
    'external_id', 'run-1', 'commit_sha', repeat('a', 40),
    'ref', 'refs/heads/main', 'event', 'push', 'is_pr', false,
    'started_at', '2026-12-11T10:00:00Z', 'completed_at', '2026-12-11T10:01:00Z',
    'action_version', '0.1.0', 'batches_expected', 1, 'batch_index', 0,
    'findings', '[{"scanner_id":"gitleaks","category":"secret","rule_id":"aws-access-key","severity":"critical","raw_severity":null,"severity_reason":"cloud credential","path":"src/config.ts","start_line":12,"end_line":12,"message":"possible key","identity_key":"aws-access-key:src/config.ts:AKIAEXAMPLE","fixable":false,"package_ecosystem":null,"package_name":null,"package_version":null,"references":[]}]'::jsonb,
    'scanners', '[{"scanner_id":"gitleaks","status":"complete","tool_version":"8.28.0","config_hash":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","truncated":false,"declared_finding_count":1}]'::jsonb
  )) ->> 'duplicate_batch'),
  'true', 'identical batch is a duplicate');
select is((select count(*) from public.finding_occurrences), 1::bigint, 'no duplicate occurrence');

-- Same index, different content -> 409 path.
select throws_ok(
  $q$ select public.ingest_scan_batch(jsonb_build_object(
    'org_id', '10000000-0000-4000-8000-000000000001',
    'project_id', 'b0000000-0000-4000-8000-000000000001',
    'repository_id', 'c0000000-0000-4000-8000-000000000001',
    'external_id', 'run-1', 'commit_sha', repeat('a', 40),
    'ref', 'refs/heads/main', 'event', 'push', 'is_pr', false,
    'batches_expected', 1, 'batch_index', 0,
    'findings', '[{"scanner_id":"gitleaks","category":"secret","rule_id":"aws-access-key","severity":"critical","raw_severity":null,"severity_reason":"cloud credential","path":"src/config.ts","start_line":99,"end_line":99,"message":"different","identity_key":"aws-access-key:src/config.ts:AKIAEXAMPLE","fixable":false,"package_ecosystem":null,"package_name":null,"package_version":null,"references":[]}]'::jsonb,
    'scanners', '[{"scanner_id":"gitleaks","status":"complete","tool_version":"8.28.0","config_hash":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","truncated":false,"declared_finding_count":1}]'::jsonb
  )) $q$,
  'secureflow_batch_conflict', 'divergent batch content conflicts');

-- Tenant mismatch is refused.
select throws_ok(
  $q$ select public.ingest_scan_batch(jsonb_build_object(
    'org_id', '20000000-0000-4000-8000-000000000099',
    'project_id', 'b0000000-0000-4000-8000-000000000001',
    'repository_id', 'c0000000-0000-4000-8000-000000000001',
    'external_id', 'run-x', 'commit_sha', repeat('a', 40),
    'ref', 'refs/heads/main', 'event', 'push', 'is_pr', false,
    'batches_expected', 1, 'batch_index', 0,
    'findings', '[]'::jsonb, 'scanners', '[]'::jsonb
  )) $q$,
  'tenant mismatch for ingest batch', 'mismatched tenant refused');

-- Scan 2: complete default-branch push with no findings auto-closes (§10.4).
select public.ingest_scan_batch(jsonb_build_object(
  'org_id', '10000000-0000-4000-8000-000000000001',
  'project_id', 'b0000000-0000-4000-8000-000000000001',
  'repository_id', 'c0000000-0000-4000-8000-000000000001',
  'external_id', 'run-2', 'commit_sha', repeat('b', 40),
  'ref', 'refs/heads/main', 'event', 'push', 'is_pr', false,
  'batches_expected', 1, 'batch_index', 0,
  'findings', '[]'::jsonb,
  'scanners', '[{"scanner_id":"gitleaks","status":"complete","tool_version":"8.28.0","config_hash":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","truncated":false,"declared_finding_count":0}]'::jsonb
));
select is((select status from public.findings), 'fixed', 'absent finding auto-fixed');
select ok(
  (select count(*) >= 1 from public.finding_events where to_status = 'fixed'),
  'auto-fix wrote an event');

-- Scan 3: same identity at a new line on the default branch reopens it.
select public.ingest_scan_batch(jsonb_build_object(
  'org_id', '10000000-0000-4000-8000-000000000001',
  'project_id', 'b0000000-0000-4000-8000-000000000001',
  'repository_id', 'c0000000-0000-4000-8000-000000000001',
  'external_id', 'run-3', 'commit_sha', repeat('c', 40),
  'ref', 'refs/heads/main', 'event', 'push', 'is_pr', false,
  'batches_expected', 1, 'batch_index', 0,
  'findings', '[{"scanner_id":"gitleaks","category":"secret","rule_id":"aws-access-key","severity":"critical","raw_severity":null,"severity_reason":"cloud credential","path":"src/config.ts","start_line":30,"end_line":30,"message":"possible key","identity_key":"aws-access-key:src/config.ts:AKIAEXAMPLE","fixable":false,"package_ecosystem":null,"package_name":null,"package_version":null,"references":[]}]'::jsonb,
  'scanners', '[{"scanner_id":"gitleaks","status":"complete","tool_version":"8.28.0","config_hash":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","truncated":false,"declared_finding_count":1}]'::jsonb
));
select is((select status from public.findings), 'reopened', 'fixed finding reopens');
select is((select count(*) from public.findings), 1::bigint, 'same fingerprint, one finding');

-- Scan 4: PR scan absent finding must NOT close it (§10.4 ephemeral).
select public.ingest_scan_batch(jsonb_build_object(
  'org_id', '10000000-0000-4000-8000-000000000001',
  'project_id', 'b0000000-0000-4000-8000-000000000001',
  'repository_id', 'c0000000-0000-4000-8000-000000000001',
  'external_id', 'run-4', 'commit_sha', repeat('d', 40),
  'ref', 'refs/pull/7/merge', 'event', 'pull_request', 'is_pr', true,
  'batches_expected', 1, 'batch_index', 0,
  'findings', '[]'::jsonb,
  'scanners', '[{"scanner_id":"gitleaks","status":"complete","tool_version":"8.28.0","config_hash":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","truncated":false,"declared_finding_count":0}]'::jsonb
));
select is((select status from public.findings), 'reopened', 'PR scan does not close');

-- Scan 5: incomplete reconciliation -> partial, no close either.
select is(
  (public.ingest_scan_batch(jsonb_build_object(
    'org_id', '10000000-0000-4000-8000-000000000001',
    'project_id', 'b0000000-0000-4000-8000-000000000001',
    'repository_id', 'c0000000-0000-4000-8000-000000000001',
    'external_id', 'run-5', 'commit_sha', repeat('e', 40),
    'ref', 'refs/heads/main', 'event', 'push', 'is_pr', false,
    'batches_expected', 1, 'batch_index', 0,
    'findings', '[]'::jsonb,
    'scanners', '[{"scanner_id":"gitleaks","status":"complete","tool_version":"8.28.0","config_hash":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","truncated":false,"declared_finding_count":3}]'::jsonb
  )) ->> 'status'),
  'partial', 'count mismatch is partial');
select is((select status from public.findings), 'reopened', 'partial scan does not close');

-- Multi-batch scan: ingesting after batch 0, complete after batch 1.
select is(
  (public.ingest_scan_batch(jsonb_build_object(
    'org_id', '10000000-0000-4000-8000-000000000001',
    'project_id', 'b0000000-0000-4000-8000-000000000001',
    'repository_id', 'c0000000-0000-4000-8000-000000000001',
    'external_id', 'run-6', 'commit_sha', repeat('f', 40),
    'ref', 'refs/heads/feature-x', 'event', 'push', 'is_pr', false,
    'batches_expected', 2, 'batch_index', 0,
    'findings', '[{"scanner_id":"gitleaks","category":"secret","rule_id":"aws-access-key","severity":"critical","raw_severity":null,"severity_reason":"cloud credential","path":"src/config.ts","start_line":31,"end_line":31,"message":"possible key","identity_key":"aws-access-key:src/config.ts:AKIAEXAMPLE","fixable":false,"package_ecosystem":null,"package_name":null,"package_version":null,"references":[]}]'::jsonb,
    'scanners', '[{"scanner_id":"gitleaks","status":"complete","tool_version":"8.28.0","config_hash":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","truncated":false,"declared_finding_count":1}]'::jsonb
  )) ->> 'status'),
  'ingesting', 'first of two batches is ingesting');
select is(
  (public.ingest_scan_batch(jsonb_build_object(
    'org_id', '10000000-0000-4000-8000-000000000001',
    'project_id', 'b0000000-0000-4000-8000-000000000001',
    'repository_id', 'c0000000-0000-4000-8000-000000000001',
    'external_id', 'run-6', 'commit_sha', repeat('f', 40),
    'ref', 'refs/heads/feature-x', 'event', 'push', 'is_pr', false,
    'batches_expected', 2, 'batch_index', 1,
    'findings', '[]'::jsonb,
    'scanners', '[{"scanner_id":"gitleaks","status":"complete","tool_version":"8.28.0","config_hash":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","truncated":false,"declared_finding_count":1}]'::jsonb
  )) ->> 'status'),
  'complete', 'second batch completes the scan');
reset role;

-- Browsers cannot mint ingest batches; members can read, outsiders cannot.
select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}', true);
set local role authenticated;
select throws_ok(
  $q$ select public.ingest_scan_batch('{}'::jsonb) $q$,
  '42501', 'permission denied for function ingest_scan_batch',
  'authenticated cannot call ingest RPC');
select is((select count(*) from public.scans), 6::bigint, 'member sees scans');
select is((select count(*) from public.findings), 1::bigint, 'member sees findings');

select set_config('request.jwt.claims', '{"sub":"33333333-3333-4333-8333-333333333333","role":"authenticated"}', true);
select is((select count(*) from public.scans), 0::bigint, 'outsider sees no scans');
select is((select count(*) from public.findings), 0::bigint, 'outsider sees no findings');
reset role;
select * from finish();
rollback;
