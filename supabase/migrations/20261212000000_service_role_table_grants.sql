-- Hosted Supabase does not grant table privileges to service_role when a
-- table is created by the migration role. Edge Functions reach public tables
-- through PostgREST under the service role, so grant the DML those functions
-- need and keep it for tables added later. Client roles are untouched: their
-- grants and RLS policies remain the only client access control.

grant usage on schema public to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
alter default privileges in schema public
  grant select, insert, update, delete on tables to service_role;
