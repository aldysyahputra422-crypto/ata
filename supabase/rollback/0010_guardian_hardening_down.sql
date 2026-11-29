-- Rollback of 0010_guardian_hardening.sql (FR-AUTH-07). Not a migration: run by hand, only if 0010 must be undone.
-- It puts back the functions exactly as 0008/0009 left them and removes what 0010 added.
-- What it cannot give back:
--   * deletion requests recorded since 0010 (the table is dropped). Requests that 0008 kept on the consent row
--     are still there, because 0010 never cleared those columns;
--   * the deletion links guardians were given after a refusal stop working;
--   * after it, a stale form can again save an old birth date, a correction link survives a new verification by
--     the same guardian, and the account's own session can answer a link it holds (what 0010 closes);
--   * the purge function of 0008 exists again. It is still not scheduled by anything;
--   * age_status reads the server's timezone files on every call again (slower, same answers).
begin;

drop function public.guardian_account_deletion(text, boolean, uuid);
drop function public.request_account_deletion();
drop function public.cancel_account_deletion_request();
drop function public.confirm_guardian_consent(text, boolean, text, text, boolean, text, uuid);
drop function public.confirm_birth_date_correction(text, boolean, text, uuid);

create or replace function public.update_profile(p_patch jsonb)
returns jsonb
language plpgsql
security definer set search_path = ''
as $$
declare
  account_id uuid := auth.uid();
  cur public.profiles;
  patch jsonb := p_patch;
  old_age text;
  new_age text;
  new_date date;
  new_zone text;
  correction boolean := false;
  result jsonb;
  row public.profiles;
begin
  if account_id is null or not public.account_session_active() then
    raise insufficient_privilege using message = 'authentication required';
  end if;
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then return jsonb_build_object('error', 'validation'); end if;
  select * into cur from public.profiles where user_id = account_id for update;
  if not found then return jsonb_build_object('error', 'not_found'); end if;
  if p_patch ? 'birth_year' then return jsonb_build_object('error', 'validation', 'field', 'birth_year'); end if;
  old_age := public.age_status(cur.birth_date, cur.birth_year, cur.timezone);
  -- the timezone this call leaves the account with: it decides today's date, so it decides the new age too
  -- (trimmed the way the profile writer stores it, so the check and the stored value cannot differ)
  new_zone := case when p_patch ? 'timezone' then nullif(btrim(p_patch ->> 'timezone'), '') else cur.timezone end;

  if p_patch ? 'birth_date' then
    patch := p_patch - 'birth_date';
    if jsonb_typeof(p_patch -> 'birth_date') <> 'string' or (p_patch ->> 'birth_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      return jsonb_build_object('error', 'validation', 'field', 'birth_date');
    end if;
    begin
      new_date := (p_patch ->> 'birth_date')::date;
    exception when others then
      return jsonb_build_object('error', 'validation', 'field', 'birth_date');
    end;
    if new_date < date '1940-01-01' or new_date > (now() - interval '5 years')::date then
      return jsonb_build_object('error', 'validation', 'field', 'birth_date');
    end if;
    if new_date is not distinct from cur.birth_date then
      new_date := null;
    else
      new_age := public.age_status(new_date, null, new_zone);
      correction := cur.birth_date is not null
        or (cur.birth_year is not null and cur.birth_year <> extract(year from new_date));
      -- adult in the saved timezone: the guardian's correction link is the way. Adult only in the timezone sent
      -- along is refused further down as a timezone change, which no correction link can settle.
      -- (a date that stays under 18 in the timezone sent along is a minor's own correction)
      if correction and old_age = 'minor' and new_age = 'adult' and public.age_status(new_date, null, cur.timezone) = 'adult' then
        insert into public.audit_log (actor_id, action, target_type) values (account_id, 'birth_date_change_refused', 'profile');
        return jsonb_build_object('error', 'guardian_verification_required', 'field', 'birth_date');
      end if;
      if correction and cur.birth_date_corrections >= public.birth_date_corrections_max() then
        return jsonb_build_object('error', 'correction_limit', 'field', 'birth_date');
      end if;
    end if;
  end if;

  -- A timezone further east reaches the 18th birthday up to a day earlier. A minor does not become an adult by
  -- moving the clock, with or without a new date in the same call: the change waits for the birthday.
  if old_age = 'minor' and new_zone is distinct from cur.timezone
    and public.age_status(coalesce(new_date, cur.birth_date),
      case when coalesce(new_date, cur.birth_date) is null then cur.birth_year end, new_zone) = 'adult'
    and public.age_status(coalesce(new_date, cur.birth_date),
      case when coalesce(new_date, cur.birth_date) is null then cur.birth_year end, cur.timezone) <> 'adult' then
    insert into public.audit_log (actor_id, action, target_type) values (account_id, 'timezone_change_refused', 'profile');
    return jsonb_build_object('error', 'guardian_verification_required', 'field', 'timezone');
  end if;

  if patch <> '{}'::jsonb then
    result := public.update_profile_unchecked(patch);
    if result ? 'error' then return result; end if;
  end if;
  if new_date is not null then
    update public.profiles set birth_date = new_date, birth_year = extract(year from new_date),
      birth_date_corrections = birth_date_corrections + correction::integer, updated_at = now() where user_id = account_id;
    update public.birth_date_corrections set status = 'superseded', token_hash = null where user_id = account_id and status = 'pending';
    insert into public.audit_log (actor_id, action, target_type, meta)
      values (account_id, case when correction then 'birth_date_corrected' else 'birth_date_set' end, 'profile',
        jsonb_build_object('from', old_age, 'to', new_age, 'by', 'account'));
  end if;
  -- the timezone can move today's date, so the status is read again whatever changed
  perform public.apply_age_change(account_id, old_age);
  select * into row from public.profiles where user_id = account_id;
  return jsonb_build_object('profile', to_jsonb(row));
end;
$$;
revoke all on function public.update_profile(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.update_profile(jsonb) to authenticated;

create or replace function public.confirm_guardian_consent(
  p_token_hash text, p_approve boolean, p_verifier_name text, p_revoke_token_hash text, p_request_deletion boolean default false)
returns jsonb
language plpgsql
security definer set search_path = ''
as $$
declare
  c public.guardian_consents;
begin
  if p_token_hash is null or p_approve is null then return jsonb_build_object('error', 'validation'); end if;
  if p_approve and (p_verifier_name is null or char_length(btrim(p_verifier_name)) not between 2 and 80
    or p_revoke_token_hash is null or p_revoke_token_hash !~ '^[0-9a-f]{64}$' or p_revoke_token_hash = p_token_hash) then
    return jsonb_build_object('error', 'validation');
  end if;
  -- profile first, then the consent: the same lock order as revoke_guardian_consent, so the two cannot deadlock
  perform 1 from public.profiles where user_id = (select user_id from public.guardian_consents where token_hash = p_token_hash) for update;
  select * into c from public.guardian_consents where token_hash = p_token_hash and status = 'pending' for update;
  if not found or c.delivery_status <> 'sent' or c.token_expires_at <= now() then
    return jsonb_build_object('error', 'invalid_token');
  end if;

  -- a correction link sent to another inbox ends once this guardian has answered
  update public.birth_date_corrections set status = 'superseded', token_hash = null
    where user_id = c.user_id and status = 'pending' and guardian_contact_hash <> c.guardian_contact_hash;
  if p_approve then
    update public.guardian_consents set status = 'verified', verified_at = now(), verification_method = 'guardian_email_link',
      verifier_name = btrim(p_verifier_name), verifier_declaration = 'parent_or_legal_guardian',
      token_hash = null, revoke_token_hash = p_revoke_token_hash where id = c.id;
    -- a guardian who now agrees withdraws an earlier request to delete the account
    update public.guardian_consents set deletion_cancelled_at = now()
      where user_id = c.user_id and deletion_requested_at is not null and deletion_cancelled_at is null
        and guardian_contact_hash = c.guardian_contact_hash;
    if found then
      insert into public.audit_log (actor_type, action, target_type, target_id, meta)
        values ('system', 'guardian_deletion_cancelled', 'guardian_consent', c.id, jsonb_build_object('reason', 'consent_verified'));
    end if;
  else
    update public.guardian_consents set status = 'declined', declined_at = now(), token_hash = null,
      deletion_requested_at = case when p_request_deletion then now() end,
      deletion_due_at = case when p_request_deletion then now() + interval '7 days' end where id = c.id;
    -- nothing the child turned on survives a refusal, and the account is pending again
    perform public.reset_ai_permissions(c.user_id, 'guardian_consent_declined');
    update public.profiles set onboarding_done = false, updated_at = now()
      where user_id = c.user_id and onboarding_done and public.age_status(birth_date, birth_year, timezone) = 'minor';
    if p_request_deletion then
      insert into public.audit_log (actor_type, action, target_type, target_id, meta)
        values ('system', 'guardian_deletion_requested', 'guardian_consent', c.id, jsonb_build_object('due_in_days', 7));
    end if;
  end if;
  insert into public.audit_log (actor_type, action, target_type, target_id, meta)
    values ('system', case when p_approve then 'guardian_consent_verified' else 'guardian_consent_declined' end,
      'guardian_consent', c.id, jsonb_build_object('version', c.version));
  return jsonb_build_object('status', case when p_approve then 'verified' else 'declined' end)
    || case when not p_approve and p_request_deletion then jsonb_build_object('deletion_requested', true) else '{}'::jsonb end;
end;
$$;
revoke all on function public.confirm_guardian_consent(text, boolean, text, text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.confirm_guardian_consent(text, boolean, text, text, boolean) to service_role;

create or replace function public.confirm_birth_date_correction(p_token_hash text, p_approve boolean, p_verifier_name text)
returns jsonb
language plpgsql
security definer set search_path = ''
as $$
declare
  k public.birth_date_corrections;
  f public.profiles;
  old_age text;
begin
  if p_token_hash is null or p_approve is null
    or (p_approve and (p_verifier_name is null or char_length(btrim(p_verifier_name)) not between 2 and 80)) then
    return jsonb_build_object('error', 'validation');
  end if;
  select * into f from public.profiles
    where user_id = (select user_id from public.birth_date_corrections where token_hash = p_token_hash) for update;
  select * into k from public.birth_date_corrections where token_hash = p_token_hash and status = 'pending' for update;
  if not found or k.delivery_status <> 'sent' or k.token_expires_at <= now() then
    return jsonb_build_object('error', 'invalid_token');
  end if;
  if not p_approve then
    update public.birth_date_corrections set status = 'declined', decided_at = now(), token_hash = null where id = k.id;
    insert into public.audit_log (actor_type, action, target_type, target_id)
      values ('system', 'birth_date_correction_declined', 'birth_date_correction', k.id);
    return jsonb_build_object('status', 'declined');
  end if;
  if f.birth_date_corrections >= public.birth_date_corrections_max() then
    return jsonb_build_object('error', 'invalid_token');
  end if;
  old_age := public.age_status(f.birth_date, f.birth_year, f.timezone);
  update public.birth_date_corrections set status = 'applied', decided_at = now(), token_hash = null,
    verification_method = 'guardian_email_link', verifier_name = btrim(p_verifier_name),
    verifier_declaration = 'parent_or_legal_guardian' where id = k.id;
  update public.profiles set birth_date = k.new_birth_date, birth_year = extract(year from k.new_birth_date),
    birth_date_corrections = birth_date_corrections + 1, updated_at = now() where user_id = k.user_id;
  insert into public.audit_log (actor_type, action, target_type, target_id, meta)
    values ('system', 'birth_date_corrected', 'birth_date_correction', k.id,
      jsonb_build_object('from', old_age, 'to', public.account_age(k.user_id), 'by', 'guardian'));
  return jsonb_build_object('status', 'applied');
end;
$$;
revoke all on function public.confirm_birth_date_correction(text, boolean, text) from public, anon, authenticated, service_role;
grant execute on function public.confirm_birth_date_correction(text, boolean, text) to service_role;

create or replace function public.guardian_consent_lookup(p_token_hash text)
returns jsonb
language plpgsql
stable
security definer set search_path = ''
as $$
declare
  c public.guardian_consents;
  k public.birth_date_corrections;
  student text;
begin
  if p_token_hash is null then return jsonb_build_object('error', 'invalid_token'); end if;
  select * into c from public.guardian_consents
    where (token_hash = p_token_hash and status = 'pending' and delivery_status = 'sent' and token_expires_at > now())
       or (revoke_token_hash = p_token_hash and status = 'verified');
  if not found then
    select * into k from public.birth_date_corrections
      where token_hash = p_token_hash and status = 'pending' and delivery_status = 'sent' and token_expires_at > now();
    if not found then return jsonb_build_object('error', 'invalid_token'); end if;
    select display_name into student from public.profiles where user_id = k.user_id;
    return jsonb_build_object('kind', 'correction', 'student_name', student, 'guardian_name', k.guardian_name,
      'birth_date', k.new_birth_date, 'expires_at', k.token_expires_at);
  end if;
  select display_name into student from public.profiles where user_id = c.user_id;
  return jsonb_build_object(
    'kind', case when c.status = 'pending' then 'confirm' else 'withdraw' end,
    'student_name', student, 'guardian_name', c.guardian_name, 'version', c.version, 'scope', c.scope,
    'expires_at', c.token_expires_at, 'verified_at', c.verified_at);
end;
$$;
revoke all on function public.guardian_consent_lookup(text) from public, anon, authenticated, service_role;
grant execute on function public.guardian_consent_lookup(text) to service_role;

create or replace function public.guardian_consent_status()
returns jsonb
language plpgsql
stable
security definer set search_path = ''
as $$
declare
  account_id uuid := auth.uid();
  f public.profiles;
  age text;
  c public.guardian_consents;
  k public.birth_date_corrections;
  base jsonb;
begin
  if account_id is null or not public.account_session_active() then
    raise insufficient_privilege using message = 'authentication required';
  end if;
  select * into f from public.profiles where user_id = account_id;
  age := public.age_status(f.birth_date, f.birth_year, f.timezone);
  select * into k from public.birth_date_corrections where user_id = account_id and status = 'pending'
    and delivery_status <> 'failed' and token_expires_at > now();
  -- account_state: pending is a minor without verified consent (every AI permission off, the request flow open)
  base := jsonb_build_object(
    'age_known', age <> 'unknown', 'birth_date_known', f.birth_date is not null, 'birth_date', f.birth_date,
    'corrections_left', greatest(public.birth_date_corrections_max() - f.birth_date_corrections, 0),
    'correction', case when k.id is null then null else jsonb_build_object('birth_date', k.new_birth_date,
      'guardian_name', k.guardian_name, 'contact_masked', k.guardian_contact_masked, 'expires_at', k.token_expires_at) end);
  if age = 'unknown' then
    return base || jsonb_build_object('required', false, 'status', 'age_unknown', 'account_state', 'age_unknown');
  end if;
  if age = 'adult' then
    return base || jsonb_build_object('required', false, 'status', 'not_required', 'account_state', 'not_required');
  end if;
  -- a request whose email never left is not shown as waiting: the account gets the form back to correct the address
  select * into c from public.guardian_consents where user_id = account_id and status <> 'superseded'
    and not (status = 'pending' and delivery_status = 'failed')
    order by requested_at desc limit 1;
  if not found then
    return base || jsonb_build_object('required', true, 'status', 'none', 'account_state', 'pending');
  end if;
  return base || jsonb_build_object(
    'required', true, 'account_state', case when c.status = 'verified' then 'granted' else 'pending' end,
    'status', case when c.status = 'pending' and c.token_expires_at <= now() then 'expired' else c.status end,
    'guardian_name', c.guardian_name, 'contact_masked', c.guardian_contact_masked, 'version', c.version, 'scope', c.scope,
    'requested_at', c.requested_at, 'expires_at', c.token_expires_at, 'delivery_status', c.delivery_status,
    'verified_at', c.verified_at, 'verification_method', c.verification_method,
    'declined_at', c.declined_at, 'revoked_at', c.revoked_at, 'revoked_by', c.revoked_by,
    'deletion_due_at', (select min(d.deletion_due_at) from public.guardian_consents d
      where d.user_id = account_id and d.deletion_requested_at is not null and d.deletion_cancelled_at is null));
end;
$$;
revoke all on function public.guardian_consent_status() from public, anon, authenticated, service_role;
grant execute on function public.guardian_consent_status() to authenticated;

create or replace function public.create_guardian_consent_request(
  p_user_id uuid, p_guardian_name text, p_contact_hash text, p_contact_masked text, p_token_hash text, p_version text,
  p_ttl_hours integer default 72)
returns jsonb
language plpgsql
security definer set search_path = ''
as $$
declare
  age text;
  request_id uuid;
  expires timestamptz;
begin
  select public.age_status(birth_date, birth_year, timezone) into age from public.profiles where user_id = p_user_id for update;
  if not found then return jsonb_build_object('error', 'not_found'); end if;
  if age = 'unknown' then return jsonb_build_object('error', 'age_required'); end if;
  if age = 'adult' then return jsonb_build_object('error', 'not_required'); end if;
  if p_guardian_name is null or char_length(btrim(p_guardian_name)) not between 2 and 80
    or p_contact_hash is null or p_contact_hash !~ '^[0-9a-f]{64}$'
    or p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$'
    or p_contact_masked is null or char_length(p_contact_masked) not between 3 and 120
    or p_version is null or char_length(p_version) not between 1 and 40
    or p_ttl_hours is null or p_ttl_hours not between 1 and 168 then
    return jsonb_build_object('error', 'validation');
  end if;
  if public.guardian_consent_verified(p_user_id) then return jsonb_build_object('error', 'already_verified'); end if;
  -- while a guardian's deletion request is open, only that guardian can be asked again: another inbox must not
  -- be able to cancel it
  if exists (select 1 from public.guardian_consents where user_id = p_user_id and deletion_requested_at is not null
      and deletion_cancelled_at is null and guardian_contact_hash <> p_contact_hash) then
    return jsonb_build_object('error', 'guardian_mismatch');
  end if;
  if (select count(*) from public.guardian_consents
      where user_id = p_user_id and requested_at > now() - interval '24 hours') >= 5 then
    return jsonb_build_object('error', 'rate_limited');
  end if;

  update public.guardian_consents set status = 'superseded', token_hash = null
    where user_id = p_user_id and status = 'pending';
  expires := now() + p_ttl_hours * interval '1 hour';
  insert into public.guardian_consents
    (user_id, version, scope, guardian_name, guardian_contact_hash, guardian_contact_masked, token_hash, token_expires_at)
    values (p_user_id, p_version, public.ai_categories(), btrim(p_guardian_name), p_contact_hash, p_contact_masked, p_token_hash, expires)
    returning id into request_id;
  insert into public.audit_log (actor_id, action, target_type, target_id)
    values (p_user_id, 'guardian_consent_requested', 'guardian_consent', request_id);
  return jsonb_build_object('id', request_id, 'expires_at', expires);
end;
$$;
revoke all on function public.create_guardian_consent_request(uuid, text, text, text, text, text, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.create_guardian_consent_request(uuid, text, text, text, text, text, integer) to service_role;

create or replace function public.export_account_data()
returns jsonb
language plpgsql
security definer set search_path = ''
as $$
declare
  account_id uuid := auth.uid();
  at_time timestamptz;
begin
  if account_id is null or not public.account_session_active() then
    raise insufficient_privilege using message = 'authentication required';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(account_id::text, 2));
  at_time := clock_timestamp();
  if (select count(*) from public.audit_log
      where actor_id = account_id and action = 'account_export' and at > at_time - interval '1 hour') >= 3 then
    return jsonb_build_object('error', 'rate_limited');
  end if;
  insert into public.audit_log (actor_id, action, target_type, at)
    values (account_id, 'account_export', 'account', at_time);

  return jsonb_build_object(
    'exported_at', at_time,
    'profile', (select to_jsonb(p) from public.profiles p where p.user_id = account_id),
    'ai_permissions', (select to_jsonb(p) from public.ai_permissions p where p.user_id = account_id),
    'consents', coalesce((select jsonb_agg(to_jsonb(c) - 'guardian_contact_hash' order by accepted_at)
      from public.consents c where c.user_id = account_id), '[]'::jsonb),
    'guardian_consents', coalesce((select jsonb_agg(
        to_jsonb(g) - 'guardian_contact_hash' - 'token_hash' - 'revoke_token_hash' - 'delivery_ref' - 'verifier_name' order by requested_at)
      from public.guardian_consents g where g.user_id = account_id), '[]'::jsonb),
    'birth_date_corrections', coalesce((select jsonb_agg(
        to_jsonb(k) - 'guardian_contact_hash' - 'token_hash' - 'delivery_ref' - 'verifier_name' order by requested_at)
      from public.birth_date_corrections k where k.user_id = account_id), '[]'::jsonb),
    'entitlements', coalesce((select jsonb_agg(to_jsonb(e) - 'created_by' - 'reason' - 'source_ref' order by created_at)
      from public.entitlements e where e.user_id = account_id), '[]'::jsonb),
    'redemptions', coalesce((select jsonb_agg(to_jsonb(r) - 'code_id' order by created_at)
      from public.redemptions r where r.user_id = account_id), '[]'::jsonb),
    'user_competitions', coalesce((select jsonb_agg(to_jsonb(u) order by created_at)
      from public.user_competitions u where u.user_id = account_id), '[]'::jsonb),
    'task_progress', coalesce((select jsonb_agg(to_jsonb(t) order by created_at, competition_key, step_id)
      from public.task_progress t where t.user_id = account_id), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.export_account_data() from public, anon, authenticated, service_role;
grant execute on function public.export_account_data() to authenticated;

create or replace function public.purge_guardian_requested_deletions()
returns jsonb
language plpgsql
security definer set search_path = ''
as $$
declare
  target record;
  done integer := 0;
begin
  for target in
    select distinct c.user_id from public.guardian_consents c
    where c.status = 'declined' and c.deletion_requested_at is not null and c.deletion_cancelled_at is null
      and c.deletion_due_at <= now()
      and public.account_age(c.user_id) <> 'adult' and not public.guardian_consent_verified(c.user_id)
  loop
    insert into public.audit_log (actor_type, action, target_type, meta)
      values ('system', 'guardian_requested_deletion_done', 'account', jsonb_build_object('by', 'guardian'));
    delete from auth.users where id = target.user_id;
    done := done + 1;
  end loop;
  return jsonb_build_object('deleted', done);
end;
$$;
revoke all on function public.purge_guardian_requested_deletions() from public, anon, authenticated, service_role;
grant execute on function public.purge_guardian_requested_deletions() to service_role;

drop function public.record_account_deletion_request(uuid, text, uuid, text);
drop table public.account_deletion_requests;
alter table public.guardian_consents
  drop constraint guardian_consents_deletion_token_check,
  drop column deletion_token_hash,
  drop column deletion_token_expires_at;

-- age_status as 0008 wrote it (reads pg_timezone_names on every call), and the table it no longer needs
create or replace function public.age_status(p_birth_date date, p_birth_year numeric, p_timezone text, p_at timestamptz default now())
returns text
language sql
stable
set search_path = ''
as $$
  select case
    when p_birth_date is not null then
      case when extract(year from age(t.today, p_birth_date)) >= 18 then 'adult' else 'minor' end
    when p_birth_year is not null then
      case when extract(year from t.today)::numeric - p_birth_year >= 19 then 'adult' else 'minor' end
    else 'unknown'
  end
  from (select (p_at at time zone coalesce(
    (select name from pg_catalog.pg_timezone_names where name = p_timezone), 'Asia/Jakarta'))::date as today) t;
$$;
drop table public.timezone_names;

commit;
