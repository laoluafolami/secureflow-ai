-- public.health: read-only liveness probe. No table access, no tenant data.
create function public.health()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'ok', true,
    'db_time', now(),
    'schema_version', 1
  );
$$;

revoke all on function public.health() from public;
grant execute on function public.health() to anon, authenticated;
