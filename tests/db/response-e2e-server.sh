#!/usr/bin/env bash
# Local test server only. Requires PostgreSQL, a reviewed PostgREST executable and a stop file.
# Run as the local postgres OS account, never with a shared/production PGHOST or database URL.
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${POSTGREST_BIN:?Set POSTGREST_BIN to the locally installed test executable}"
: "${RESPONSE_DB_STOP_FILE:?Set RESPONSE_DB_STOP_FILE to a new local test stop-file path}"
if [[ -e "$RESPONSE_DB_STOP_FILE" ]]; then
  echo "Stop file already exists; remove the previous test's stop file before starting" >&2
  exit 2
fi
if [[ -n "${PGHOST:-}" || -n "${PGHOSTADDR:-}" || -n "${PGSERVICE:-}" ]]; then
  echo "This harness accepts only the default local PostgreSQL Unix socket" >&2
  exit 2
fi
"${MIGRATION_CHECK_NODE:-node}" --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/migrations/check-migration-versions.mjs
db="reviewlens_test_$$"
export PGOPTIONS='-c client_min_messages=warning'
createdb "$db"
child_pid=""
cleanup() {
  if [[ -n "$child_pid" ]]; then
    kill "$child_pid" 2>/dev/null || true
    wait "$child_pid" 2>/dev/null || true
  fi
  dropdb --if-exists "$db"
}
trap cleanup EXIT
# Match Supabase/PostgREST's UTC timestamp contract without changing the cluster timezone.
psql --no-psqlrc --quiet --set ON_ERROR_STOP=1 --dbname "$db" --command "alter database \"$db\" set timezone to 'UTC'"
psql --no-psqlrc --quiet --set ON_ERROR_STOP=1 --dbname "$db" --file tests/db/supabase-auth-shim.sql
for migration in supabase/migrations/*.sql; do
  psql --no-psqlrc --quiet --set ON_ERROR_STOP=1 --dbname "$db" --file "$migration"
done
psql --no-psqlrc --quiet --set ON_ERROR_STOP=1 --dbname "$db" --file tests/fixtures/response-db.sql
# Public synthetic fixture signing key. The HTTP adapter accepts only sessions validated by
# the existing local auth fixture. This key and the test authenticator must never be deployed.
PGRST_DB_URI="postgresql:///$db?host=/var/run/postgresql" \
PGRST_DB_SCHEMAS=public PGRST_DB_ANON_ROLE=anon PGRST_DB_MAX_ROWS=100 \
PGRST_JWT_SECRET='reviewlens-response-e2e-public-test-key-only' \
PGRST_SERVER_HOST=127.0.0.1 PGRST_SERVER_PORT=54331 \
  "$POSTGREST_BIN" &
child_pid=$!
echo "Prepared throwaway response browser database: $db"
while [[ ! -e "$RESPONSE_DB_STOP_FILE" ]]; do
  if ! kill -0 "$child_pid" 2>/dev/null; then
    wait "$child_pid"
    exit 1
  fi
  sleep 1
done
