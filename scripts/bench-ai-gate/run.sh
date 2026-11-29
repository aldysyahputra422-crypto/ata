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
echo "== one check at a time (1 client, 10 s): latency of one 2-second check"
for s in poll_before_k1 poll_before_k3 poll_before_k8 poll_after; do printf '%-16s ' "$s"; bench "$s" -c 1 -T 10; done
echo "== capacity (16 clients, 10 s): checks per second the database can serve"
for s in poll_before_k1 poll_before_k3 poll_before_k8 poll_after; do printf '%-16s ' "$s"; bench "$s" -c 16 -j 4 -T 10; done
echo "== N parallel streams, each checking every 2 s for 60 s (rate N/2 per second)"
for n in 100 1000; do for s in poll_before_k3 poll_after; do printf 'N=%-5s %-16s ' "$n" "$s"; bench "$s" -c 16 -j 4 -T 60 -R $((n / 2)); done; done
