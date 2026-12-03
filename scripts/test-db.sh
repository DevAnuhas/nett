#!/bin/sh
# Isolated Postgres for DB tests: bare Supabase Postgres image (auth schema + roles, no services)
# with every migration applied. Usage: scripts/test-db.sh <port>   (re-run to reset it)
# Then: NETT_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:<port>/postgres bun run test:db
set -eu
port="${1:?usage: scripts/test-db.sh <port>}"
name="nett-db-${port}"
image="public.ecr.aws/supabase/postgres:17.12.0.006"
docker rm -f "$name" >/dev/null 2>&1 || true
docker run -d --name "$name" -e POSTGRES_PASSWORD=postgres -p "${port}:5432" "$image" >/dev/null
i=0
until docker exec "$name" pg_isready -U postgres -h 127.0.0.1 >/dev/null 2>&1; do
  i=$((i + 1)); [ "$i" -gt 60 ] && { echo "postgres did not start" >&2; exit 1; }; sleep 1
done
sleep 2 # init scripts finish after the socket is ready
for f in supabase/migrations/*.sql; do
  docker exec -i "$name" psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q < "$f"
done
# GoTrue's tables nett reads, which the bare image lacks (GoTrue creates them at startup).
for f in packages/server/test/db/fixtures/*.sql; do
  docker exec -i "$name" psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q < "$f"
done
echo "ready: postgresql://postgres:postgres@127.0.0.1:${port}/postgres"
