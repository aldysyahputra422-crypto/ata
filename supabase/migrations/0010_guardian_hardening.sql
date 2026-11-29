-- FR-AUTH-07 hardening on top of 0008 (guardian consent). Local file; not applied to any remote project.
--   1. update_profile refuses a request made from a profile that has changed since it was read (if_updated_at),
--      and never changes a birth date without that marker.
--   2. A verified consent ends every birth date correction link issued before it, same inbox or not.
--   3. The account a link is about cannot answer it from its own session (p_actor_id).
--   4. The audit trail of a guardian's answer carries the inbox it was sent to (hash and masked form).
--   5. Deletion requests get their own table and their own paths (guardian link kept after a refusal; the account
--      from Profil). They are recorded and traceable. Nothing is scheduled and nothing deletes an account:
--      the purge function of 0008 is removed and no due date is stored or shown any more.
--   6. age_status no longer reads pg_timezone_names on every call (the view reads the server's timezone files each
--      time, and the AI gate evaluates age on every check): valid names are looked up in a table instead.
-- public.guardian_consents keeps its name and its status column (0009 has a trigger on it); two columns are added.

-- The timezone names this server knows, copied once. Only age_status reads it; no role has any access.
create table public.timezone_names (name text primary key);
alter table public.timezone_names enable row level security;
revoke all on public.timezone_names from public, anon, authenticated, service_role;
-- stated rather than left to the default: no row is visible or writable through any role's policy
create policy timezone_names_no_access on public.timezone_names for all using (false) with check (false);
insert into public.timezone_names (name) select name from pg_catalog.pg_timezone_names;

-- Same answers as 0008's age_status. A name in the table is taken as valid without reading the catalog; any
-- other value is still checked against pg_timezone_names (so a zone the server learns later is honoured, at the
-- old cost), and whatever is not a timezone name, or cannot be used after all, means Asia/Jakarta as before.
create or replace function public.age_status(p_birth_date date, p_birth_year numeric, p_timezone text, p_at timestamptz default now())
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  today date;
  known boolean;
begin
  -- two separate checks, in this order: the catalog is only read for a name the table does not have
  if p_timezone is null then
    known := false;
  elsif exists (select 1 from public.timezone_names where name = p_timezone) then
    known := true;
  else
    known := exists (select 1 from pg_catalog.pg_timezone_names where name = p_timezone);
  end if;
  if known then
    begin
      today := (p_at at time zone p_timezone)::date;
    exception when others then
      today := null;
    end;
  end if;
  today := coalesce(today, (p_at at time zone 'Asia/Jakarta')::date);
  return case
    when p_birth_date is not null then
      case when extract(year from age(today, p_birth_date)) >= 18 then 'adult' else 'minor' end
    when p_birth_year is not null then
      case when extract(year from today)::numeric - p_birth_year >= 19 then 'adult' else 'minor' end
    else 'unknown'
  end;
end;
$$;

alter table public.guardian_consents
  add column deletion_token_hash text unique check (deletion_token_hash ~ '^[0-9a-f]{64}$'),
  add column deletion_token_expires_at timestamptz,
  add constraint guardian_consents_deletion_token_check
    check (deletion_token_hash is null or (status = 'declined' and deletion_token_expires_at is not null));

create table public.account_deletion_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  requested_by text not null check (requested_by in ('guardian', 'student')),
  status text not null default 'recorded' check (status in ('recorded', 'cancelled')),
  guardian_consent_id uuid references public.guardian_consents (id) on delete set null,
  guardian_contact_hash text check (guardian_contact_hash ~ '^[0-9a-f]{64}$'),
  requested_at timestamptz not null default now(),
  cancelled_at timestamptz,
  cancelled_by text check (cancelled_by in ('guardian', 'student', 'system')),
  check ((requested_by = 'guardian') = (guardian_contact_hash is not null)),
  check ((status = 'cancelled') = (cancelled_at is not null and cancelled_by is not null))
);
-- one open request per account and requester: the student, and each guardian inbox on its own
create unique index account_deletion_requests_one_open_idx
  on public.account_deletion_requests (user_id, requested_by, coalesce(guardian_contact_hash, ''))
  where status = 'recorded';
create index account_deletion_requests_user_at_idx on public.account_deletion_requests (user_id, requested_at);

alter table public.account_deletion_requests enable row level security;
revoke all on public.account_deletion_requests from public, anon, authenticated, service_role;
-- No role writes this table directly, service_role included: rows change only through the functions below.
grant select (id, user_id, requested_by, status, requested_at, cancelled_at, cancelled_by)
  on public.account_deletion_requests to authenticated, service_role;
create policy account_deletion_requests_read_own on public.account_deletion_requests for select to authenticated
  using (user_id = (select auth.uid()) and (select public.account_session_active()));

-- Requests 0008 kept on the consent row move here with their state. Nothing is deleted; the old columns stay
-- (unused from now on) so that this migration can be undone without losing them.
insert into public.account_deletion_requests
  (user_id, requested_by, status, guardian_consent_id, guardian_contact_hash, requested_at, cancelled_at, cancelled_by)
  select g.user_id, 'guardian', case when g.deletion_cancelled_at is null then 'recorded' else 'cancelled' end,
    g.id, g.guardian_contact_hash, g.deletion_requested_at, g.deletion_cancelled_at,
    case when g.deletion_cancelled_at is not null then 'guardian' end
  from (select * from public.guardian_consents where deletion_requested_at is not null and deletion_cancelled_at is not null
    union all
    -- every cancelled request is history and is kept; of the open ones, the earliest per guardian inbox
    (select distinct on (user_id, guardian_contact_hash) * from public.guardian_consents
      where deletion_requested_at is not null and deletion_cancelled_at is null
      order by user_id, guardian_contact_hash, deletion_requested_at)) g;

-- No automatic deletion exists until the Product Owner approves one: the function that carried it out goes.
drop function public.purge_guardian_requested_deletions();

-- One open request per account and requester (each guardian inbox counts as its own requester); asking again
-- returns the one that is open.
create function public.record_account_deletion_request(p_user_id uuid, p_by text, p_consent_id uuid, p_contact_hash text)
returns uuid
language plpgsql
security definer set search_path = ''
as $$
declare
  request_id uuid;
begin
  select id into request_id from public.account_deletion_requests
    where user_id = p_user_id and requested_by = p_by and status = 'recorded'
      and guardian_contact_hash is not distinct from p_contact_hash;
  if found then return request_id; end if;
  insert into public.account_deletion_requests (user_id, requested_by, guardian_consent_id, guardian_contact_hash)
    values (p_user_id, p_by, p_consent_id, p_contact_hash) returning id into request_id;
  insert into public.audit_log (actor_type, actor_id, action, target_type, target_id, meta)
    values (case when p_by = 'student' then 'user' else 'system' end, case when p_by = 'student' then p_user_id end,
      'account_deletion_requested', 'account_deletion_request', request_id, jsonb_build_object('by', p_by, 'scheduled', false));
  return request_id;
end;
$$;
revoke all on function public.record_account_deletion_request(uuid, text, uuid, text) from public, anon, authenticated, service_role;

-- update_profile: as in 0008, plus the version marker (if_updated_at).
create or replace function public.update_profile(p_patch jsonb)
returns jsonb
language plpgsql
security definer set search_path = ''
as $$
declare
  account_id uuid := auth.uid();
  cur public.profiles;
  patch jsonb;
  old_age text;
  new_age text;
  new_date date;
  new_zone text;
  seen timestamptz;
  correction boolean := false;
  result jsonb;
  row public.profiles;
begin
  if account_id is null or not public.account_session_active() then
    raise insufficient_privilege using message = 'authentication required';
  end if;
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then return jsonb_build_object('error', 'validation'); end if;
  patch := p_patch - 'if_updated_at';
  select * into cur from public.profiles where user_id = account_id for update;
  if not found then return jsonb_build_object('error', 'not_found'); end if;
  if p_patch ? 'birth_year' then return jsonb_build_object('error', 'validation', 'field', 'birth_year'); end if;
  -- What the caller last read (profiles.updated_at). A form filled before the profile changed elsewhere, for
  -- instance before the guardian confirmed a corrected birth date, is refused here whatever the screen shows.
  if p_patch ? 'if_updated_at' then
    if jsonb_typeof(p_patch -> 'if_updated_at') <> 'string' then
      return jsonb_build_object('error', 'validation', 'field', 'if_updated_at');
    end if;
    begin
      seen := (p_patch ->> 'if_updated_at')::timestamptz;
    exception when others then
      return jsonb_build_object('error', 'validation', 'field', 'if_updated_at');
    end;
    if seen is distinct from cur.updated_at then
      insert into public.audit_log (actor_id, action, target_type) values (account_id, 'profile_update_stale', 'profile');
      return jsonb_build_object('error', 'stale', 'updated_at', cur.updated_at);
    end if;
  end if;
  old_age := public.age_status(cur.birth_date, cur.birth_year, cur.timezone);
  -- the timezone this call leaves the account with: it decides today's date, so it decides the new age too
  -- (trimmed the way the profile writer stores it, so the check and the stored value cannot differ)
  new_zone := case when p_patch ? 'timezone' then nullif(btrim(p_patch ->> 'timezone'), '') else cur.timezone end;

  if p_patch ? 'birth_date' then
    patch := patch - 'birth_date';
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
      -- a birth date never changes on a request that does not say which profile it was made from
      if not (p_patch ? 'if_updated_at') then
        return jsonb_build_object('error', 'version_required', 'field', 'birth_date');
      end if;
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

-- The guardian's answer: as in 0008, plus the refusal of the account's own session, the end of every earlier
-- correction link on approval, the deletion link on refusal, and the inbox (hash and masked) in the audit trail.
drop function public.confirm_guardian_consent(text, boolean, text, text, boolean);
create function public.confirm_guardian_consent(
  p_token_hash text, p_approve boolean, p_verifier_name text, p_revoke_token_hash text, p_request_deletion boolean default false,
  p_deletion_token_hash text default null, p_actor_id uuid default null)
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
  if p_deletion_token_hash is not null and (p_approve or p_deletion_token_hash !~ '^[0-9a-f]{64}$' or p_deletion_token_hash = p_token_hash) then
    return jsonb_build_object('error', 'validation');
  end if;
  -- profile first, then the consent: the same lock order as revoke_guardian_consent, so the two cannot deadlock
  perform 1 from public.profiles where user_id = (select user_id from public.guardian_consents where token_hash = p_token_hash) for update;
  select * into c from public.guardian_consents where token_hash = p_token_hash and status = 'pending' for update;
  if not found or c.delivery_status <> 'sent' or c.token_expires_at <= now() then
    return jsonb_build_object('error', 'invalid_token');
  end if;

  -- The account the consent is for cannot answer it, token or not. The link stays valid for the guardian.
  if p_actor_id is not null and p_actor_id = c.user_id then
    insert into public.audit_log (actor_id, action, target_type, target_id)
      values (p_actor_id, 'guardian_self_confirmation_refused', 'guardian_consent', c.id);
    return jsonb_build_object('error', 'self_confirmation');
  end if;

  -- A verified consent ends every birth date correction link issued before it, to the same inbox or another:
  -- a correction is asked for again under the consent that now stands. A refusal ends those sent elsewhere.
  update public.birth_date_corrections set status = 'superseded', token_hash = null
    where user_id = c.user_id and status = 'pending' and (p_approve or guardian_contact_hash <> c.guardian_contact_hash);
  if p_approve then
    update public.guardian_consents set status = 'verified', verified_at = now(), verification_method = 'guardian_email_link',
      verifier_name = btrim(p_verifier_name), verifier_declaration = 'parent_or_legal_guardian',
      token_hash = null, revoke_token_hash = p_revoke_token_hash where id = c.id;
    -- deletion links kept from earlier refusals end for good: they must not work again once this consent ends
    update public.guardian_consents set deletion_token_hash = null, deletion_token_expires_at = null
      where user_id = c.user_id and deletion_token_hash is not null;
    -- a guardian who now agrees withdraws an earlier request to delete the account
    update public.account_deletion_requests set status = 'cancelled', cancelled_at = now(), cancelled_by = 'guardian'
      where user_id = c.user_id and status = 'recorded' and requested_by = 'guardian'
        and guardian_contact_hash = c.guardian_contact_hash;
    if found then
      insert into public.audit_log (actor_type, action, target_type, target_id, meta)
        values ('system', 'account_deletion_request_cancelled', 'guardian_consent', c.id,
          jsonb_build_object('by', 'guardian', 'reason', 'consent_verified'));
    end if;
  else
    -- the guardian keeps a separate link to ask for deletion later (or to take that request back)
    update public.guardian_consents set status = 'declined', declined_at = now(), token_hash = null,
      deletion_token_hash = p_deletion_token_hash,
      deletion_token_expires_at = case when p_deletion_token_hash is not null then now() + interval '30 days' end
      where id = c.id;
    -- nothing the child turned on survives a refusal, and the account is pending again
    perform public.reset_ai_permissions(c.user_id, 'guardian_consent_declined');
    update public.profiles set onboarding_done = false, updated_at = now()
      where user_id = c.user_id and onboarding_done and public.age_status(birth_date, birth_year, timezone) = 'minor';
    -- recorded and traceable; nothing is scheduled and nothing is deleted by this
    if p_request_deletion then
      perform public.record_account_deletion_request(c.user_id, 'guardian', c.id, c.guardian_contact_hash);
    end if;
  end if;
  insert into public.audit_log (actor_type, action, target_type, target_id, meta)
    values ('system', case when p_approve then 'guardian_consent_verified' else 'guardian_consent_declined' end,
      'guardian_consent', c.id, jsonb_build_object('version', c.version, 'method', 'guardian_email_link',
        'contact_hash', c.guardian_contact_hash, 'contact_masked', c.guardian_contact_masked)
        || case when p_approve then jsonb_build_object('declaration', 'parent_or_legal_guardian') else '{}'::jsonb end);
  return jsonb_build_object('status', case when p_approve then 'verified' else 'declined' end)
    || case when not p_approve and p_request_deletion then jsonb_build_object('deletion_requested', true) else '{}'::jsonb end;
end;
$$;
revoke all on function public.confirm_guardian_consent(text, boolean, text, text, boolean, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.confirm_guardian_consent(text, boolean, text, text, boolean, text, uuid) to service_role;

drop function public.confirm_birth_date_correction(text, boolean, text);
create function public.confirm_birth_date_correction(p_token_hash text, p_approve boolean, p_verifier_name text, p_actor_id uuid default null)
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
  if p_actor_id is not null and p_actor_id = k.user_id then
    insert into public.audit_log (actor_id, action, target_type, target_id)
      values (p_actor_id, 'guardian_self_confirmation_refused', 'birth_date_correction', k.id);
    return jsonb_build_object('error', 'self_confirmation');
  end if;
  if not p_approve then
    update public.birth_date_corrections set status = 'declined', decided_at = now(), token_hash = null where id = k.id;
    insert into public.audit_log (actor_type, action, target_type, target_id, meta)
      values ('system', 'birth_date_correction_declined', 'birth_date_correction', k.id,
        jsonb_build_object('contact_hash', k.guardian_contact_hash, 'contact_masked', k.guardian_contact_masked));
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
      jsonb_build_object('from', old_age, 'to', public.account_age(k.user_id), 'by', 'guardian',
        'method', 'guardian_email_link', 'declaration', 'parent_or_legal_guardian',
        'contact_hash', k.guardian_contact_hash, 'contact_masked', k.guardian_contact_masked));
  return jsonb_build_object('status', 'applied');
end;
$$;
revoke all on function public.confirm_birth_date_correction(text, boolean, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.confirm_birth_date_correction(text, boolean, text, uuid) to service_role;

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
    if not found then
      -- the link a guardian keeps after refusing: it asks for the account's deletion, or takes that back
      select * into c from public.guardian_consents
        where deletion_token_hash = p_token_hash and status = 'declined' and deletion_token_expires_at > now()
          and public.account_age(user_id) <> 'adult' and not public.guardian_consent_verified(user_id);
      if not found then return jsonb_build_object('error', 'invalid_token'); end if;
      select display_name into student from public.profiles where user_id = c.user_id;
      return jsonb_build_object('kind', 'deletion', 'student_name', student, 'guardian_name', c.guardian_name,
        'expires_at', c.deletion_token_expires_at, 'user_id', c.user_id,
        'deletion_request', (select jsonb_build_object('status', d.status, 'requested_at', d.requested_at)
          from public.account_deletion_requests d
          where d.user_id = c.user_id and d.requested_by = 'guardian' and d.guardian_contact_hash = c.guardian_contact_hash
          order by d.requested_at desc limit 1));
    end if;
    select display_name into student from public.profiles where user_id = k.user_id;
    return jsonb_build_object('kind', 'correction', 'student_name', student, 'guardian_name', k.guardian_name,
      'birth_date', k.new_birth_date, 'expires_at', k.token_expires_at, 'user_id', k.user_id);
  end if;
  select display_name into student from public.profiles where user_id = c.user_id;
  return jsonb_build_object(
    'kind', case when c.status = 'pending' then 'confirm' else 'withdraw' end,
    'student_name', student, 'guardian_name', c.guardian_name, 'version', c.version, 'scope', c.scope,
    'expires_at', c.token_expires_at, 'verified_at', c.verified_at, 'user_id', c.user_id);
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
      'guardian_name', k.guardian_name, 'contact_masked', k.guardian_contact_masked, 'expires_at', k.token_expires_at) end,
    -- open requests to delete the account: recorded and traceable, not scheduled (no date is promised)
    'deletion_requests', coalesce((select jsonb_agg(jsonb_build_object('requested_by', d.requested_by,
        'status', d.status, 'requested_at', d.requested_at) order by d.requested_at)
      from public.account_deletion_requests d where d.user_id = account_id and d.status = 'recorded'), '[]'::jsonb));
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
    'declined_at', c.declined_at, 'revoked_at', c.revoked_at, 'revoked_by', c.revoked_by);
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
  -- while guardians' deletion requests are open, only a guardian who has one can be asked again: an inbox
  -- that asked for nothing must not be able to answer in their place
  if exists (select 1 from public.account_deletion_requests where user_id = p_user_id and status = 'recorded'
      and requested_by = 'guardian')
    and not exists (select 1 from public.account_deletion_requests where user_id = p_user_id and status = 'recorded'
      and requested_by = 'guardian' and guardian_contact_hash = p_contact_hash) then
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
        to_jsonb(g) - 'guardian_contact_hash' - 'token_hash' - 'revoke_token_hash' - 'deletion_token_hash' - 'delivery_ref' - 'verifier_name' order by requested_at)
      from public.guardian_consents g where g.user_id = account_id), '[]'::jsonb),
    'account_deletion_requests', coalesce((select jsonb_agg(to_jsonb(d) - 'guardian_contact_hash' order by requested_at)
      from public.account_deletion_requests d where d.user_id = account_id), '[]'::jsonb),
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

-- The link a guardian keeps after refusing: asks for the account's deletion or takes that request back. The
-- request is recorded once however often the link is used; the link ends after 30 days, when the account is
-- an adult, or when a consent has been verified since. The account's own session cannot use it.
create function public.guardian_account_deletion(p_token_hash text, p_cancel boolean default false, p_actor_id uuid default null)
returns jsonb
language plpgsql
security definer set search_path = ''
as $$
declare
  c public.guardian_consents;
  request_id uuid;
begin
  if p_token_hash is null or p_cancel is null then return jsonb_build_object('error', 'validation'); end if;
  perform 1 from public.profiles
    where user_id = (select user_id from public.guardian_consents where deletion_token_hash = p_token_hash) for update;
  select * into c from public.guardian_consents where deletion_token_hash = p_token_hash and status = 'declined' for update;
  if not found or c.deletion_token_expires_at <= now() or public.account_age(c.user_id) = 'adult'
    or public.guardian_consent_verified(c.user_id) then
    return jsonb_build_object('error', 'invalid_token');
  end if;
  if p_actor_id is not null and p_actor_id = c.user_id then
    insert into public.audit_log (actor_id, action, target_type, target_id)
      values (p_actor_id, 'guardian_self_confirmation_refused', 'guardian_consent', c.id);
    return jsonb_build_object('error', 'self_confirmation');
  end if;
  if p_cancel then
    update public.account_deletion_requests set status = 'cancelled', cancelled_at = now(), cancelled_by = 'guardian'
      where user_id = c.user_id and status = 'recorded' and requested_by = 'guardian'
        and guardian_contact_hash = c.guardian_contact_hash
      returning id into request_id;
    if request_id is null then return jsonb_build_object('error', 'not_found'); end if;
    insert into public.audit_log (actor_type, action, target_type, target_id, meta)
      values ('system', 'account_deletion_request_cancelled', 'account_deletion_request', request_id, jsonb_build_object('by', 'guardian'));
    return jsonb_build_object('status', 'cancelled');
  end if;
  perform public.record_account_deletion_request(c.user_id, 'guardian', c.id, c.guardian_contact_hash);
  return jsonb_build_object('status', 'recorded');
end;
$$;
revoke all on function public.guardian_account_deletion(text, boolean, uuid) from public, anon, authenticated, service_role;
grant execute on function public.guardian_account_deletion(text, boolean, uuid) to service_role;

-- The account's own request, from Profil. Recorded for the team to act on; it deletes nothing by itself.
create function public.request_account_deletion()
returns jsonb
language plpgsql
security definer set search_path = ''
as $$
declare
  account_id uuid := auth.uid();
begin
  if account_id is null or not public.account_session_active() then
    raise insufficient_privilege using message = 'authentication required';
  end if;
  perform 1 from public.profiles where user_id = account_id for update;
  perform public.record_account_deletion_request(account_id, 'student', null, null);
  return jsonb_build_object('status', 'recorded');
end;
$$;
revoke all on function public.request_account_deletion() from public, anon, authenticated, service_role;
grant execute on function public.request_account_deletion() to authenticated;

-- Takes back the account's own request. A guardian's request is not the account's to cancel.
create function public.cancel_account_deletion_request()
returns jsonb
language plpgsql
security definer set search_path = ''
as $$
declare
  account_id uuid := auth.uid();
  request_id uuid;
begin
  if account_id is null or not public.account_session_active() then
    raise insufficient_privilege using message = 'authentication required';
  end if;
  update public.account_deletion_requests set status = 'cancelled', cancelled_at = now(), cancelled_by = 'student'
    where user_id = account_id and status = 'recorded' and requested_by = 'student' returning id into request_id;
  if request_id is null then return jsonb_build_object('error', 'not_found'); end if;
  insert into public.audit_log (actor_id, action, target_type, target_id, meta)
    values (account_id, 'account_deletion_request_cancelled', 'account_deletion_request', request_id, jsonb_build_object('by', 'student'));
  return jsonb_build_object('status', 'cancelled');
end;
$$;
revoke all on function public.cancel_account_deletion_request() from public, anon, authenticated, service_role;
grant execute on function public.cancel_account_deletion_request() to authenticated;
