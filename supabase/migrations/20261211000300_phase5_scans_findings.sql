-- Phase 5: scans, findings and ingestion (§7.4/§7.5, §10.1/§10.3/§10.4).
-- Clients hold SELECT only (member RLS). All writes happen inside
-- app.ingest_scan_batch(), reachable only through the service-role-only
-- public wrapper below, in a single transaction per batch.

create table public.scans (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null
    references public.organisations (id) on delete restrict,
  project_id uuid not null
    references public.projects (id) on delete restrict,
  repository_id uuid not null
    references public.repositories (id) on delete restrict,
  external_id text not null check (char_length(external_id) between 1 and 128),
  commit_sha text not null check (commit_sha ~ '^[0-9a-f]{40}$'),
  ref text not null check (char_length(ref) between 1 and 512),
  event text not null
    check (event in ('push', 'pull_request', 'schedule', 'workflow_dispatch')),
  is_pr boolean not null default false,
  status text not null default 'ingesting'
    check (status in ('ingesting', 'complete', 'partial')),
  batches_expected int not null check (batches_expected >= 1),
  batches_received int not null default 0 check (batches_received >= 0),
  findings_expected int not null default 0 check (findings_expected >= 0),
  findings_received int not null default 0 check (findings_received >= 0),
  started_at timestamptz,
  completed_at timestamptz,
  action_version text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, external_id)
);

create index scans_org_idx on public.scans (org_id);
create index scans_project_created_idx
  on public.scans (project_id, created_at desc);

create table public.scan_scanners (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null
    references public.organisations (id) on delete restrict,
  scan_id uuid not null
    references public.scans (id) on delete restrict,
  scanner_id text not null
    check (scanner_id in ('gitleaks', 'semgrep', 'trivy', 'checkov')),
  tool_version text,
  config_hash text check (config_hash is null or config_hash ~ '^[0-9a-f]{64}$'),
  status text not null
    check (status in ('complete', 'failed', 'partial')),
  declared_count int not null default 0 check (declared_count >= 0),
  received_count int not null default 0 check (received_count >= 0),
  truncated boolean not null default false,
  error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (scan_id, scanner_id)
);

create index scan_scanners_scan_idx on public.scan_scanners (scan_id);

create table public.findings (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null
    references public.organisations (id) on delete restrict,
  project_id uuid not null
    references public.projects (id) on delete restrict,
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{64}$'),
  scanner_id text not null
    check (scanner_id in ('gitleaks', 'semgrep', 'trivy', 'checkov')),
  rule_id text not null,
  category text not null,
  severity text not null
    check (severity in ('critical', 'high', 'medium', 'low', 'unknown')),
  raw_severity text,
  confidence text,
  cvss numeric(3, 1) check (cvss is null or cvss between 0 and 10),
  title text,
  package jsonb,
  status text not null default 'open'
    check (status in ('open', 'fixed', 'accepted', 'false_positive', 'reopened')),
  first_seen_scan_id uuid not null
    references public.scans (id) on delete restrict,
  last_seen_scan_id uuid not null
    references public.scans (id) on delete restrict,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, fingerprint)
);

create index findings_org_status_idx on public.findings (org_id, status);
create index findings_project_idx on public.findings (project_id);

create table public.finding_occurrences (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null
    references public.organisations (id) on delete restrict,
  finding_id uuid not null
    references public.findings (id) on delete restrict,
  scan_id uuid not null
    references public.scans (id) on delete restrict,
  commit_sha text,
  path text not null,
  -- 0 stands for "tool reported no line" so the unique key can dedupe.
  start_line int not null default 0 check (start_line >= 0),
  end_line int check (end_line is null or end_line >= 0),
  message text,
  created_at timestamptz not null default now(),
  unique (finding_id, scan_id, path, start_line)
);

create index finding_occurrences_finding_idx
  on public.finding_occurrences (finding_id);
create index finding_occurrences_scan_idx
  on public.finding_occurrences (scan_id);

create table public.finding_events (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null
    references public.organisations (id) on delete restrict,
  finding_id uuid not null
    references public.findings (id) on delete restrict,
  actor_type text not null check (actor_type in ('user', 'system', 'service_role')),
  actor_id uuid,
  from_status text,
  to_status text not null,
  reason text,
  created_at timestamptz not null default now()
);

create index finding_events_finding_idx
  on public.finding_events (finding_id, created_at);

-- Batch receipts live in the private app schema: pure ingest bookkeeping,
-- never client-visible.
create table app.scan_batches (
  scan_id uuid not null references public.scans (id) on delete restrict,
  batch_index int not null check (batch_index >= 0),
  finding_count int not null check (finding_count >= 0),
  content_hash text not null,
  received_at timestamptz not null default now(),
  primary key (scan_id, batch_index)
);

-- Privilege floor: clients SELECT only, anon nothing.
revoke all on table public.scans, public.scan_scanners, public.findings,
  public.finding_occurrences, public.finding_events
  from public, anon, authenticated;
grant select on table public.scans, public.scan_scanners, public.findings,
  public.finding_occurrences, public.finding_events
  to authenticated;

alter table public.scans enable row level security;
alter table public.scan_scanners enable row level security;
alter table public.findings enable row level security;
alter table public.finding_occurrences enable row level security;
alter table public.finding_events enable row level security;

create policy scans_select_member
  on public.scans for select to authenticated
  using (app.is_member(org_id));

create policy scan_scanners_select_member
  on public.scan_scanners for select to authenticated
  using (app.is_member(org_id));

create policy findings_select_member
  on public.findings for select to authenticated
  using (app.is_member(org_id));

create policy finding_occurrences_select_member
  on public.finding_occurrences for select to authenticated
  using (app.is_member(org_id));

create policy finding_events_select_member
  on public.finding_events for select to authenticated
  using (app.is_member(org_id));

-- §10.3 fingerprint: sha256 over scanner|category|rule|normalised path|
-- identity_key. Line numbers are excluded by design.
create or replace function app.finding_fingerprint(
  p_scanner_id text,
  p_category text,
  p_rule_id text,
  p_path text,
  p_identity_key text
)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(
    sha256(convert_to(concat_ws(
      '|',
      p_scanner_id,
      p_category,
      p_rule_id,
      regexp_replace(btrim(p_path), '^\./', ''),
      p_identity_key
    ), 'UTF8')),
    'hex'
  );
$$;

revoke all on function app.finding_fingerprint(text, text, text, text, text)
  from public, anon, authenticated;
grant execute on function app.finding_fingerprint(text, text, text, text, text)
  to service_role;
grant usage on schema app to service_role;

-- §10.1 step 6: one transaction per batch — scan upsert, scanner upsert,
-- finding upsert + occurrences, batch accounting, audit, queue enqueue.
-- Duplicate batch_index with identical content is a no-op (200 path);
-- same index with different content raises P0001 (409 path).
create or replace function app.ingest_scan_batch(
  p_org_id uuid,
  p_project_id uuid,
  p_repository_id uuid,
  p_external_id text,
  p_commit_sha text,
  p_ref text,
  p_event text,
  p_is_pr boolean,
  p_started_at timestamptz,
  p_completed_at timestamptz,
  p_action_version text,
  p_batches_expected int,
  p_batch_index int,
  p_findings jsonb,
  p_scanners jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_scan_id uuid;
  v_is_new boolean := false;
  v_commit_matches boolean := false;
  v_existing_hash text;
  v_batch_hash text;
  v_default_branch text;
  v_is_default_branch boolean := false;
  v_finding jsonb;
  v_fingerprint text;
  v_finding_id uuid;
  v_prior_status text;
  v_batches_received int;
  v_findings_received int;
  v_findings_expected int;
  v_status text;
  v_all_scanners_complete boolean;
begin
  -- Tenant consistency: the repository must belong to the project and the
  -- project to the organisation carried by the ingest token.
  if not exists (
    select 1
      from public.projects p
     where p.id = p_project_id and p.org_id = p_org_id
  ) or not exists (
    select 1
      from public.repositories r
     where r.id = p_repository_id and r.project_id = p_project_id
  ) then
    raise exception 'tenant mismatch for ingest batch'
      using errcode = '23514';
  end if;

  select r.default_branch into v_default_branch
    from public.repositories r
   where r.id = p_repository_id;
  v_is_default_branch := p_event = 'push'
    and v_default_branch is not null
    and p_ref = 'refs/heads/' || v_default_branch;

  -- Scan row: first batch creates it; later batches attach to it. The same
  -- external_id at a different commit is a hard conflict (§3.3).
  insert into public.scans (
    org_id, project_id, repository_id, external_id, commit_sha, ref, event,
    is_pr, batches_expected, started_at, action_version
  ) values (
    p_org_id, p_project_id, p_repository_id, p_external_id, p_commit_sha,
    p_ref, p_event, p_is_pr, p_batches_expected, p_started_at,
    p_action_version
  )
  on conflict (project_id, external_id) do nothing
  returning id into v_scan_id;

  if v_scan_id is null then
    select s.id, (s.commit_sha = p_commit_sha)
      into v_scan_id, v_commit_matches
      from public.scans s
     where s.project_id = p_project_id and s.external_id = p_external_id
     for update;
    if not coalesce(v_commit_matches, false) then
      raise exception 'secureflow_scan_conflict'
        using errcode = 'P0001';
    end if;
  else
    v_is_new := true;
  end if;

  -- Batch receipt: identical redelivery is idempotent; divergent content
  -- under the same index is a 409 (§3.3).
  v_batch_hash := encode(
    sha256(convert_to(
      coalesce(p_findings, '[]'::jsonb)::text
        || coalesce(p_scanners, '[]'::jsonb)::text,
      'UTF8')),
    'hex'
  );
  select b.content_hash into v_existing_hash
    from app.scan_batches b
   where b.scan_id = v_scan_id and b.batch_index = p_batch_index
   for update;
  if v_existing_hash is not null then
    if v_existing_hash = v_batch_hash then
      return jsonb_build_object(
        'scan_id', v_scan_id,
        'status', (select s.status from public.scans s where s.id = v_scan_id),
        'duplicate_batch', true
      );
    end if;
    raise exception 'secureflow_batch_conflict'
      using errcode = 'P0001';
  end if;
  insert into app.scan_batches (scan_id, batch_index, finding_count, content_hash)
  values (
    v_scan_id,
    p_batch_index,
    coalesce(jsonb_array_length(coalesce(p_findings, '[]'::jsonb)), 0),
    v_batch_hash
  );

  -- Scanner metadata is repeated on every batch; upsert idempotently (§4).
  insert into public.scan_scanners (
    org_id, scan_id, scanner_id, tool_version, config_hash, status,
    declared_count, truncated
  )
  select
    p_org_id,
    v_scan_id,
    s ->> 'scanner_id',
    s ->> 'tool_version',
    nullif(s ->> 'config_hash', ''),
    s ->> 'status',
    coalesce((s ->> 'declared_finding_count')::int, 0),
    coalesce((s ->> 'truncated')::boolean, false)
  from jsonb_array_elements(coalesce(p_scanners, '[]'::jsonb)) as s
  on conflict (scan_id, scanner_id) do update set
    tool_version = excluded.tool_version,
    config_hash = excluded.config_hash,
    status = excluded.status,
    declared_count = excluded.declared_count,
    truncated = excluded.truncated,
    updated_at = now();

  -- Findings + occurrences. Only default-branch scans mutate lifecycle
  -- status (§10.4): fixed -> reopened here; PR scans never change status.
  for v_finding in select * from jsonb_array_elements(
    coalesce(p_findings, '[]'::jsonb)
  ) loop
    v_fingerprint := app.finding_fingerprint(
      v_finding ->> 'scanner_id',
      v_finding ->> 'category',
      v_finding ->> 'rule_id',
      v_finding ->> 'path',
      coalesce(v_finding ->> 'identity_key', '')
    );

    select f.status into v_prior_status
      from public.findings f
     where f.project_id = p_project_id and f.fingerprint = v_fingerprint;

    insert into public.findings (
      org_id, project_id, fingerprint, scanner_id, rule_id, category,
      severity, raw_severity, confidence, cvss, title, package,
      first_seen_scan_id, last_seen_scan_id
    ) values (
      p_org_id,
      p_project_id,
      v_fingerprint,
      v_finding ->> 'scanner_id',
      v_finding ->> 'rule_id',
      v_finding ->> 'category',
      v_finding ->> 'severity',
      nullif(v_finding ->> 'raw_severity', ''),
      nullif(v_finding ->> 'confidence', ''),
      nullif(v_finding ->> 'cvss', '')::numeric,
      left(coalesce(nullif(v_finding ->> 'rule_id', ''), 'finding'), 300),
      case
        when nullif(v_finding ->> 'package_name', '') is null then null
        else jsonb_build_object(
          'ecosystem', nullif(v_finding ->> 'package_ecosystem', ''),
          'name', v_finding ->> 'package_name',
          'version', nullif(v_finding ->> 'package_version', '')
        )
      end,
      v_scan_id,
      v_scan_id
    )
    on conflict (project_id, fingerprint) do update set
      scanner_id = excluded.scanner_id,
      rule_id = excluded.rule_id,
      category = excluded.category,
      severity = excluded.severity,
      raw_severity = excluded.raw_severity,
      confidence = excluded.confidence,
      cvss = excluded.cvss,
      title = excluded.title,
      package = excluded.package,
      last_seen_scan_id = excluded.last_seen_scan_id,
      status = case
        when findings.status = 'fixed' and v_is_default_branch
          then 'reopened'
        else findings.status
      end,
      resolved_at = case
        when findings.status = 'fixed' and v_is_default_branch
          then null
        else findings.resolved_at
      end,
      updated_at = now()
    returning id into v_finding_id;

    if v_prior_status = 'fixed' and v_is_default_branch then
      insert into public.finding_events (
        org_id, finding_id, actor_type, from_status, to_status, reason
      ) values (
        p_org_id, v_finding_id, 'system', 'fixed', 'reopened',
        'seen again in scan ' || p_external_id
      );
    end if;

    insert into public.finding_occurrences (
      org_id, finding_id, scan_id, commit_sha, path, start_line, end_line,
      message
    ) values (
      p_org_id,
      v_finding_id,
      v_scan_id,
      p_commit_sha,
      v_finding ->> 'path',
      coalesce(nullif(v_finding ->> 'start_line', '')::int, 0),
      nullif(v_finding ->> 'end_line', '')::int,
      v_finding ->> 'message'
    )
    on conflict (finding_id, scan_id, path, start_line) do nothing;
  end loop;

  -- Per-scanner received counts, then scan-level reconciliation (§4.2).
  update public.scan_scanners ss set
    received_count = (
      select count(*)
        from public.finding_occurrences o
        join public.findings f on f.id = o.finding_id
       where o.scan_id = v_scan_id and f.scanner_id = ss.scanner_id
    ),
    updated_at = now()
  where ss.scan_id = v_scan_id;

  select count(*) into v_batches_received
    from app.scan_batches b where b.scan_id = v_scan_id;
  select count(*) into v_findings_received
    from public.finding_occurrences o where o.scan_id = v_scan_id;
  select coalesce(sum(ss.declared_count), 0) into v_findings_expected
    from public.scan_scanners ss where ss.scan_id = v_scan_id;

  select bool_and(ss.status = 'complete' and ss.received_count = ss.declared_count)
    into v_all_scanners_complete
    from public.scan_scanners ss
   where ss.scan_id = v_scan_id;
  v_all_scanners_complete := coalesce(v_all_scanners_complete, false);

  if v_batches_received < p_batches_expected then
    v_status := 'ingesting';
  elsif v_findings_received = v_findings_expected and v_all_scanners_complete then
    v_status := 'complete';
  else
    v_status := 'partial';
  end if;

  update public.scans s set
    batches_received = v_batches_received,
    findings_received = v_findings_received,
    findings_expected = v_findings_expected,
    status = v_status,
    completed_at = case
      when v_batches_received >= p_batches_expected
        then coalesce(p_completed_at, now())
      else s.completed_at
    end,
    updated_at = now()
  where s.id = v_scan_id;

  -- Auto-close (§10.4): only a complete default-branch scan, only findings
  -- whose scanner completed here, never human states.
  if v_status = 'complete' and v_is_default_branch then
    with closed as (
      update public.findings f set
        status = 'fixed',
        resolved_at = now(),
        updated_at = now()
      where f.project_id = p_project_id
        and f.status in ('open', 'reopened')
        and f.last_seen_scan_id <> v_scan_id
        and f.scanner_id in (
          select ss.scanner_id
            from public.scan_scanners ss
           where ss.scan_id = v_scan_id
             and ss.status = 'complete'
             and ss.received_count = ss.declared_count
        )
      returning f.id, f.org_id
    )
    insert into public.finding_events (
      org_id, finding_id, actor_type, from_status, to_status, reason
    )
    select
      c.org_id, c.id, 'system', null, 'fixed',
      'absent from complete scan ' || p_external_id
    from closed c;
  end if;

  if v_is_new then
    insert into public.audit_logs (
      org_id, actor_type, action, target_type, target_id, metadata
    ) values (
      p_org_id, 'system', 'scan.received', 'scan', v_scan_id,
      jsonb_build_object(
        'external_id', p_external_id,
        'commit_sha', p_commit_sha,
        'event', p_event
      )
    );
  end if;

  -- Queue downstream work in the same transaction when pgmq is installed
  -- (Phase 10 formalises the queue; the guard keeps fresh databases valid).
  if exists (select 1 from pg_extension where extname = 'pgmq') then
    perform pgmq.send(
      'scan-processing',
      jsonb_build_object('scan_id', v_scan_id, 'org_id', p_org_id)
    );
  end if;

  return jsonb_build_object(
    'scan_id', v_scan_id,
    'status', v_status,
    'duplicate_batch', false
  );
end;
$$;

revoke all on function app.ingest_scan_batch(
    uuid, uuid, uuid, text, text, text, text, boolean,
    timestamptz, timestamptz, text, int, int, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function app.ingest_scan_batch(
    uuid, uuid, uuid, text, text, text, text, boolean,
    timestamptz, timestamptz, text, int, int, jsonb, jsonb)
  to service_role;

-- Thin PostgREST-callable wrapper (§7.5 access path). Execute is granted to
-- the service role only: browsers cannot call it, and the tenant identity
-- comes from the verified ingest JWT, never from client input.
create or replace function public.ingest_scan_batch(p_batch jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  return app.ingest_scan_batch(
    (p_batch ->> 'org_id')::uuid,
    (p_batch ->> 'project_id')::uuid,
    (p_batch ->> 'repository_id')::uuid,
    p_batch ->> 'external_id',
    p_batch ->> 'commit_sha',
    p_batch ->> 'ref',
    p_batch ->> 'event',
    coalesce((p_batch ->> 'is_pr')::boolean, false),
    nullif(p_batch ->> 'started_at', '')::timestamptz,
    nullif(p_batch ->> 'completed_at', '')::timestamptz,
    p_batch ->> 'action_version',
    (p_batch ->> 'batches_expected')::int,
    (p_batch ->> 'batch_index')::int,
    p_batch -> 'findings',
    p_batch -> 'scanners'
  );
end;
$$;

revoke all on function public.ingest_scan_batch(jsonb)
  from public, anon, authenticated;
grant execute on function public.ingest_scan_batch(jsonb)
  to service_role;


-- service_role (Edge Functions via PostgREST) reads/writes these tables
-- through the RPC; explicit grants keep the contract independent of
-- project default privileges.
grant select, insert, update, delete
  on public.scans, public.scan_scanners, public.findings,
     public.finding_occurrences, public.finding_events
  to service_role;
grant select, insert, update, delete
  on app.scan_batches to service_role;
