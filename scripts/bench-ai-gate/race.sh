#!/usr/bin/env bash
# Two-connection test of the 0011 trigger on a throwaway local Postgres (docker): a new AI key and the end of
# guardian consent must not pass each other. PGlite has one connection, so this cannot run in the test suite.
# Never run against a Supabase project. Usage: scripts/bench-ai-gate/race.sh  (exit 0 = all cases as expected)
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; repo="$(cd "$here/../.." && pwd)"
name=ata-race-ai-credentials
docker rm -f $name >/dev/null 2>&1 || true
trap 'docker rm -f $name >/dev/null 2>&1 || true' EXIT
docker run -d --name $name -e POSTGRES_PASSWORD=bench -v "$repo/supabase/migrations:/mig:ro" -v "$here:/bench:ro" postgres:16-alpine >/dev/null
until docker exec $name pg_isready -U postgres -q; do sleep 1; done; sleep 2
psql() { docker exec -i $name psql -U postgres -v ON_ERROR_STOP=1 -q -X -A -t "$@"; }
psql -f /bench/setup.sql >/dev/null 2>&1
for f in $(ls "$repo/supabase/migrations" | sort); do psql -f "/mig/$f" >/dev/null 2>&1; done
psql -f /bench/data.sql >/dev/null 2>&1

# Account 1500 of the bench data: a minor with verified guardian consent.
user=00000000-0000-4000-8000-000000001500; session=11111111-0000-4000-8000-000000001500
as="set role authenticated; select set_config('request.jwt.claims', '{\"sub\":\"$user\",\"session_id\":\"$session\"}', false);"
put="select public.ai_credential_put((public.ai_credential_begin() ->> 'connection_id')::uuid, 'openai', null, 'model-x', '1234', 1, 'aXY=', 'Y2lwaGVy', 'dGFn', 'd3JhcA==', (extract(epoch from now()) + 3600)::bigint);"
# What every consent change of 0008/0010 does: hold the account's profile row, then change the consent (the 0009
# trigger deletes the account's keys in the same transaction).
end_consent="select 1 from public.profiles where user_id = '$user' for update; update public.guardian_consents set status = 'revoked', revoked_at = now() where user_id = '$user' and status = 'verified';"
reset() { psql -c "delete from public.ai_credentials where user_id = '$user'; update public.guardian_consents set status = 'verified', revoked_at = null where user_id = '$user' and status = 'revoked';" >/dev/null; }
keys() { psql -c "select count(*) from public.ai_credentials where user_id = '$user'"; }
fail=0; expect() { if [ "$2" = "$3" ]; then echo "ok    $1: $2"; else echo "FAIL  $1: got $2, expected $3"; fail=1; fi; }

reset
psql -c "$as $put" >/dev/null; expect "control: a minor with verified consent stores a key" "$(keys)" 1

reset
(psql -c "begin; $end_consent select pg_sleep(3); commit;" >/dev/null) &
sleep 1
out=$(psql -c "$as $put" 2>&1 || true); wait
expect "consent ends first, key stored meanwhile: the insert does not wait and is refused" "$(echo "$out" | grep -c 'could not obtain lock on row')" 1
expect "consent ends first: keys left" "$(keys)" 0
out=$(psql -c "$as $put" 2>&1 || true)
expect "after the consent ended: refused by the gate" "$(echo "$out" | grep -c 'guardian consent required')" 1

reset
(psql -c "begin; $as $put select pg_sleep(3); commit;" >/dev/null) &
sleep 1
start=$(date +%s); psql -c "$end_consent" >/dev/null; waited=$(( $(date +%s) - start )); wait
expect "key stored first, consent ends meanwhile: the change waits for the insert (seconds waited >= 1)" "$([ $waited -ge 1 ] && echo yes || echo no)" yes
expect "key stored first: keys left" "$(keys)" 0

# The same second case without the lock (the trigger as it was before): the key survives. This shows the case bites.
reset
psql -c "create or replace function public.ai_credentials_require_access() returns trigger language plpgsql security definer set search_path = '' as \$\$
declare decision jsonb := public.ai_processing_gate(new.user_id, 'profil');
begin
  if coalesce((decision ->> 'allowed')::boolean, false) or decision ->> 'reason' = 'permission_off' then return new; end if;
  raise insufficient_privilege using message = 'guardian consent required';
end; \$\$;" >/dev/null
(psql -c "begin; $as $put select pg_sleep(3); commit;" >/dev/null) &
sleep 1
psql -c "$end_consent" >/dev/null; wait
expect "without the lock (old trigger), key stored first: keys left (the bug)" "$(keys)" 1
exit $fail
