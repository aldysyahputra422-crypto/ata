-- AI gate hardening and one-call gate (FR-AUTH-07, FR-AUTH-09, FR-BYOK-02). Adds to 0008 and 0009; changes
-- no table and no existing function.

-- The decisions for several categories of the calling session in one call (null: all eight). Each decision is
-- still taken by ai_processing_gate (0008), once per category asked for: this function adds no rule of its own.
-- Tanya Ata asks it once per request, once right before dispatch, and once per 2-second check while an answer
-- streams, instead of one can_process_ai round trip per category.
create function public.can_process_ai_many(p_categories text[] default null)
returns jsonb
language plpgsql
stable
security definer set search_path = ''
as $$
declare
  account_id uuid := auth.uid();
  active boolean := auth.uid() is not null and public.account_session_active();
  category text;
  decisions jsonb := '{}'::jsonb;
begin
  -- Only real categories, each once: the cost is bounded by the eight that exist.
  for category in
    select c from unnest(public.ai_categories()) c where p_categories is null or c = any (p_categories)
  loop
    decisions := decisions || jsonb_build_object(category,
      case when active then public.ai_processing_gate(account_id, category)
        else jsonb_build_object('allowed', false, 'reason', 'signed_out') end);
  end loop;
  return jsonb_build_object('user_id', account_id, 'decisions', decisions);
end;
$$;
revoke all on function public.can_process_ai_many(text[]) from public, anon, authenticated, service_role;
grant execute on function public.can_process_ai_many(text[]) to authenticated;

-- No AI key is stored or changed for an account that may not use AI: under 18 without verified guardian consent,
-- age unknown, or no profile. Enforced on the table for every insert and every update of any column, so it holds
-- for every writer: a direct call to ai_credential_put that skips the application's own check, and any write to a
-- row that was stored while the account still had access.
create function public.ai_credentials_require_access()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
declare
  decision jsonb;
begin
  -- A new key and the end of guardian consent must not pass each other: every change of consent or birth date
  -- holds the account's profile row (for update, 0008/0010) while it deletes the account's keys. A new row takes
  -- the same row for share before asking the gate, so either this insert sees the change and is refused, or the
  -- change waits for this insert and deletes the key. It never waits (nowait), so it cannot deadlock with a change
  -- that is waiting for this session's rows: the insert fails instead and the key is not stored. An update needs
  -- no lock: its row is already visible to the change, which deletes it.
  if tg_op = 'INSERT' then
    perform 1 from public.profiles where user_id = new.user_id for share nowait;
  end if;
  decision := public.ai_processing_gate(new.user_id, 'profil');
  if coalesce((decision ->> 'allowed')::boolean, false) or decision ->> 'reason' = 'permission_off' then
    return new;
  end if;
  raise insufficient_privilege using message = 'guardian consent required';
end;
$$;
revoke all on function public.ai_credentials_require_access() from public, anon, authenticated, service_role;
create trigger ai_credentials_require_access before insert or update on public.ai_credentials
  for each row execute function public.ai_credentials_require_access();
