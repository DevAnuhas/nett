#!/bin/sh
# Regenerates packages/app-api/fixtures/*.json (docs/ios/ARCHITECTURE.md §4.4) from real handler
# responses: the contract test in write mode, against an isolated test database.
# Usage (from anywhere):
#   scripts/test-db.sh 55450
#   NETT_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55450/postgres \
#     packages/app-api/scripts/export-fixtures.sh
# Then run the same test without the variable (bun run test:db) to check the fixtures replay.
set -eu
cd "$(dirname "$0")/../../.."
: "${NETT_TEST_DATABASE_URL:?set NETT_TEST_DATABASE_URL to an isolated test database (scripts/test-db.sh)}"
NETT_APP_FIXTURES=write bunx vitest run --project app-api-db packages/app-api/test/db/contract.test.ts
