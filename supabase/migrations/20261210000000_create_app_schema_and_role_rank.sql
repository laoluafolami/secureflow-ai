-- Phase 2 P2.1: private `app` schema and the canonical role ordering.
--
-- `app` is not exposed through PostgREST (supabase/config.toml keeps
-- api.schemas = ["public"]), so helpers and private tables there cannot be
-- probed or reached by clients directly. Role checks are expressed through
-- app.is_member(), an explicit permission matrix, or both; rank alone never
-- stands in callers' place of an explicit check. Unknown roles fail closed
-- (rank 0), so a mistyped or future role string matches no minimum role.

create schema if not exists app;

-- Deny-by-default floor. `authenticated` receives schema USAGE only so that
-- RLS policies calling app.is_member() can resolve it; no function in this
-- schema is granted to any client role except is_member() (P2.2).
revoke all on schema app from public;
revoke all on schema app from anon;
grant usage on schema app to authenticated;

create or replace function app.role_rank(p_role text)
returns integer
language sql
immutable
security invoker
set search_path = ''
as $$
  select case p_role
    when 'viewer' then 1
    when 'developer' then 2
    when 'security_manager' then 3
    when 'admin' then 4
    when 'owner' then 5
    -- NULL (not 0) for unknown/null so every >= comparison is NULL -> false
    else null
  end;
$$;

revoke all on function app.role_rank(text) from public;
revoke all on function app.role_rank(text) from anon;
revoke all on function app.role_rank(text) from authenticated;
