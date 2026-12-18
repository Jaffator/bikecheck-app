#!/usr/bin/env bash
# The Manuals from the dev database to production (ADR 0050): pg_dump of the `manuals` schema,
# scp, restore on the server, then the chunk count there must match the local one.
#
#   BIKECHECK_SERVER=root@<server IP> npm run manuals:push
#
# Needs the dev stack up (docker-compose.yml) and root SSH to the server. Runbook: docs/deploy.md.
set -euo pipefail

: "${BIKECHECK_SERVER:?set BIKECHECK_SERVER, e.g. root@<server IP>}"
REPO_ROOT="$(cd "$(dirname "$0")/../../../../.." && pwd)"
DUMP="$(mktemp)"
trap 'rm -f "$DUMP"' EXIT

# ---------- Local ----------
local_db() {
  docker compose -f "$REPO_ROOT/docker-compose.yml" exec -T db-monolith sh -c "$1"
}
LOCAL_COUNT="$(local_db 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tAc "SELECT count(*) FROM manuals.chunks"')"
echo "local: $LOCAL_COUNT chunks"
local_db 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc -n manuals' > "$DUMP"
echo "dump: $(du -h "$DUMP" | cut -f1)"

# ---------- Production ----------
scp "$DUMP" "$BIKECHECK_SERVER:/tmp/manuals.dump"
# --clean drops the old schema's objects first; search reads nothing for those seconds, not an error.
REMOTE_COUNT="$(ssh "$BIKECHECK_SERVER" '
  set -euo pipefail
  cd /opt/bikecheck
  dc() { docker compose --env-file .env.production -f docker-compose.prod.yml "$@"; }
  dc exec -T db-monolith sh -c "pg_restore -U \"\$POSTGRES_USER\" -d monolith --clean --if-exists --no-owner" < /tmp/manuals.dump
  rm -f /tmp/manuals.dump
  dc exec -T db-monolith sh -c "psql -U \"\$POSTGRES_USER\" -d monolith -tAc \"SELECT count(*) FROM manuals.chunks\""
')"
echo "production: $REMOTE_COUNT chunks"

if [ "$LOCAL_COUNT" != "$REMOTE_COUNT" ]; then
  echo "chunk counts differ" >&2
  exit 1
fi
echo "ok"
