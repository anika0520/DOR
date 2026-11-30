#!/bin/sh
# Apply database migrations (with a wait-for-database retry loop), then start the app.
set -e

if [ "${RUN_MIGRATIONS:-true}" = "true" ]; then
  attempt=0
  until alembic upgrade head; do
    attempt=$((attempt + 1))
    if [ "$attempt" -ge 30 ]; then
      echo "Database not reachable after 30 attempts, giving up" >&2
      exit 1
    fi
    echo "Waiting for database (attempt $attempt)..." >&2
    sleep 2
  done
fi

exec "$@"
