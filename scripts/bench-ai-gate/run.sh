#!/usr/bin/env bash
# Measures the cost of Tanya Ata's 2-second gate check on a throwaway local Postgres (docker). Never run against a
# Supabase project. Usage: scripts/bench-ai-gate/run.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; repo="$(cd "$here/../.." && pwd)"
docker rm -f ata-bench-ai-gate >/dev/null 2>&1 || true
docker run -d --name ata-bench-ai-gate -e POSTGRES_PASSWORD=bench -v "$repo/supabase/migrations:/mig:ro" -v "$here:/bench:ro" postgres:16-alpine >/dev/null
trap 'docker rm -f ata-bench-ai-gate >/dev/null 2>&1 || true' EXIT
until docker exec ata-bench-ai-gate pg_isready -U postgres -q; do sleep 1; done; sleep 2
psql() { docker exec ata-bench-ai-gate psql -U postgres -v ON_ERROR_STOP=1 -q "$@"; }
psql -f /bench/setup.sql
for f in $(ls "$repo/supabase/migrations" | sort); do psql -f "/mig/$f" >/dev/null; done
psql -f /bench/data.sql
bench() { docker exec ata-bench-ai-gate pgbench -U postgres -d postgres -n -f "/bench/$1.sql" "${@:2}" 2>&1 | grep -E "latency average|tps =|number of failed|lag" | tr '\n' ' '; echo; }
echo "== one check at a time (1 client, 8 s): database time of one 2-second check"
for s in poll_before_k1 poll_after_k1 poll_before_k3 poll_after_k3 poll_before_k8 poll_after_k8; do printf '%-16s ' "$s"; bench "$s" -c 1 -T 8; done
echo "== capacity (16 clients, 8 s): checks per second this database serves"
for s in poll_before_k3 poll_after_k3; do printf '%-16s ' "$s"; bench "$s" -c 16 -j 4 -T 8; done
echo "== N parallel streams for 60 s, each checking every 2 s (N/2 checks per second)"
for n in 50 200; do for s in poll_before_k3 poll_after_k3; do printf 'N=%-5s %-16s ' "$n" "$s"; bench "$s" -c 16 -j 4 -T 60 -R $((n / 2)); done; done
echo "== EXPERIMENT (not shipped): the same with age_status reading a table instead of pg_timezone_names"
psql -f /bench/experiment-fast-timezone.sql
for s in poll_before_k3 poll_after_k3 poll_after_k8; do printf '%-16s ' "$s"; bench "$s" -c 1 -T 8; done
printf '%-16s ' "capacity after_k3"; bench poll_after_k3 -c 16 -j 4 -T 8
printf 'N=%-5s %-16s ' 1000 poll_after_k3; bench poll_after_k3 -c 16 -j 4 -T 60 -R 500
