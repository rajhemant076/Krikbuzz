#!/bin/bash
set -eu
if [[ -z "${RAILWAY_ENVIRONMENT_ID:-}" ]]; then
  exec node dist/server/index.js
fi
export ARCHIVE_ENABLED="${ARCHIVE_ENABLED:-true}"
# PostgreSQL retains all durable data. Redis is only a process-local relay.
export REDIS_URL=redis://127.0.0.1:6379 HUB_WORKERS=2
export TRUST_PROXY_HOPS=1
redis-server --bind 127.0.0.1 --protected-mode yes --save "" --appendonly no --dir /tmp &
redis_pid=$!
app_pid=""
cleanup() {
  kill "$redis_pid" ${app_pid:+"$app_pid"} 2>/dev/null || true
  wait || true
}
trap cleanup EXIT
trap 'exit 0' TERM INT
for ((i=0; i<50; i++)); do
  if redis-cli ping 2>/dev/null | grep -qx PONG; then break; fi
  sleep 0.1
done
redis-cli ping | grep -qx PONG
node dist/server/index.js &
app_pid=$!
# Restart the container if either process stops unexpectedly.
wait -n || true
exit 1
