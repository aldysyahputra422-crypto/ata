#!/usr/bin/env bash
# Measures the cost of Tanya Ata's 2-second gate check on a throwaway local Postgres (docker). Never run against a
# Supabase project. Usage: scripts/bench-ai-gate/run.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; repo="$(cd "$here/../.." && pwd)"
bench() { docker exec ata-bench-ai-gate pgbench -U postgres -d postgres -n -f "/bench/$1.sql" "${@:2}" 2>&1 | grep -E "latency average|tps =|number of failed|lag" | tr '\n' ' '; echo; }
psql() { docker exec ata-bench-ai-gate psql -U postgres -v ON_ERROR_STOP=1 -q "$@"; }
trap 'docker rm -f ata-bench-ai-gate >/dev/null 2>&1 || true' EXIT
# The same measurements twice: without 0010 (age_status reads pg_timezone_names) and on the full stack (0010 reads
# zone names from a table). 0011 does not need 0010, so leaving it out is a valid database.
for skip in 0010 none; do
  echo "######## migrations 0001-0011, skipping: $skip"
  docker rm -f ata-bench-ai-gate >/dev/null 2>&1 || true
  docker run -d --name ata-bench-ai-gate -e POSTGRES_PASSWORD=bench -v "$repo/supabase/migrations:/mig:ro" -v "$here:/bench:ro" postgres:16-alpine >/dev/null
  until docker exec ata-bench-ai-gate pg_isready -U postgres -q; do sleep 1; done; sleep 2
  psql -f /bench/setup.sql
  for f in $(ls "$repo/supabase/migrations" | sort); do case "$f" in "$skip"*) ;; *) psql -f "/mig/$f" >/dev/null ;; esac; done
  psql -f /bench/data.sql
  echo "== one check at a time (1 client, 8 s): database time of one 2-second check"
  for s in poll_before_k1 poll_after_k1 poll_before_k3 poll_after_k3 poll_before_k8 poll_after_k8; do printf '%-16s ' "$s"; bench "$s" -c 1 -T 8; done
  echo "== one stream for 60 s, checking every 2 s (30 checks)"
  for s in poll_before_k3 poll_after_k3; do printf '%-16s ' "$s"; bench "$s" -c 1 -T 60 -R 0.5; done
  echo "== capacity (16 clients, 8 s): checks per second this database serves"
  for s in poll_before_k3 poll_after_k3; do printf '%-16s ' "$s"; bench "$s" -c 16 -j 4 -T 8; done
  echo "== N parallel streams for 60 s, each checking every 2 s (N/2 checks per second)"
  for n in 50 200 1000; do for s in poll_before_k3 poll_after_k3; do printf 'N=%-5s %-16s ' "$n" "$s"; bench "$s" -c 16 -j 4 -T 60 -R $((n / 2)); done; done
done
