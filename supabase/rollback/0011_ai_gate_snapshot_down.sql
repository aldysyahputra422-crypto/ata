-- Rollback of 0011_ai_gate_snapshot.sql. Not a migration: run by hand only when 0011 has to be undone.
-- Removes the two functions and the trigger 0011 added. No data is lost and no table is changed. The application
-- falls back to one can_process_ai call per category when can_process_ai_many is missing.
begin;
drop trigger if exists ai_credentials_require_access on public.ai_credentials;
drop function if exists public.ai_credentials_require_access();
drop function if exists public.can_process_ai_many(text[]);
commit;
