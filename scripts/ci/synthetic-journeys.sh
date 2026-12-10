#!/bin/bash
# Run the release journeys on the production build and a disposable Supabase stack.
set -euo pipefail
umask 077
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux ]]

root=$PWD
scratch=$(mktemp -d "$RUNNER_TEMP/nett-journeys.XXXXXXXX")
project=nett-journeys-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT
db=supabase_db_$project
edge_cache=supabase_edge_runtime_$project
edge_cache_dir=/root/.cache/deno
# The default Edge Runtime image in the pinned Supabase CLI 3.5.0.
edge_image=public.ecr.aws/supabase/edge-runtime:v1.80.0
edge_cache_container=$project-edge-cache
api=http://127.0.0.1:54321
export NETT_APP_URL=http://localhost:3000
loopback_pid=
edge_pid=
web_pid=
endpoint_statuses=

redact_sessions() {
  sed -E 's/((access_token|refresh_token|token_hash|code)(=|%3[dD]))[[:alnum:]_.%+-]+/\1[redacted]/g; s/eyJ[[:alnum:]_-]+\.[[:alnum:]_-]+\.[[:alnum:]_-]+/[redacted-jwt]/g'
}

cleanup() {
  local status=$?
  trap - EXIT
  set +e
  if ((status != 0)); then
    docker ps -a --filter "name=$project" --format '{{.Names}} {{.Status}}'
    # Startup/status output can carry ephemeral credentials. Keep only stages and health in CI logs.
    cat "$scratch/loopback.log" 2>/dev/null
    if [[ -n $endpoint_statuses ]]; then
      printf 'Last readiness statuses (the web, then each edge route): %s\n' "$endpoint_statuses"
      for log in "$scratch/web.log" "$scratch/edge.log"; do
        if [[ -f $log ]]; then
          grep -iE 'error|not found|failed|unavailable|ready' "$log" | tail -n 12 | redact_sessions
        fi
      done
    fi
  fi
  for pid in "$web_pid" "$edge_pid" "$loopback_pid"; do
    if [[ -n $pid ]]; then
      kill "$pid" 2>/dev/null
      wait "$pid" 2>/dev/null
    fi
  done
  if [[ -f $scratch/supabase/config.jsonc ]]; then
    supabase stop --workdir "$scratch" --project-id "$project" --no-backup >/dev/null 2>&1
  fi
  docker rm -f "$edge_cache_container" >/dev/null 2>&1
  docker volume rm "$edge_cache" >/dev/null 2>&1
  docker network rm "$project" >/dev/null 2>&1
  rm -r "$scratch"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# The workflow supplies no production credentials. Keep activation flags and provider keys absent
# even if this runner image gains environment defaults later.
unset OPENAI_API_KEY NETT_APNS APNS_PRIVATE_KEY APNS_TEAM_ID APNS_KEY_ID APNS_TOPIC
unset SUPABASE_ACCESS_TOKEN SUPABASE_SECRET_KEY NETT_EMAIL_CODES E2E_EMAIL_CODES NETT_BUILD_PLACEHOLDER_ENV
unset E2E_FUNCTIONS_URL

echo 'Preparing bundles and the local stack'
bun run bundle:functions
# Every function config.jsonc lists (scripts/functions.ts): each is served, so each needs its bundle.
functions=$(bun scripts/functions.ts | tr '\n' ' ')
git archive HEAD supabase | tar -x -C "$scratch"
sed -i -E "s/^( *\"project_id\": )\"[^\"]*\"/\1\"$project\"/" "$scratch/supabase/config.jsonc"
grep -Fq "\"project_id\": \"$project\"" "$scratch/supabase/config.jsonc"
for name in $functions; do
  cp "supabase/functions/$name/bundle.js" "$scratch/supabase/functions/$name/bundle.js"
done

# Seed the cache with the same resolver used to serve the functions. Only the
# dependency bootstrap can reach public registries. It receives no stack secrets.
docker pull "$edge_image" >/dev/null
edge_image_id=$(docker image inspect "$edge_image" --format '{{.Id}}')
docker volume create --label "com.supabase.cli.project=$project" \
  --label "com.docker.compose.project=$project" "$edge_cache" >/dev/null
for cache_network in bridge none; do
  printf 'Resolving locked Edge bundles on network %s\n' "$cache_network"
  docker run --rm --name "$edge_cache_container" --pull=never --network "$cache_network" \
    --env "DENO_DIR=$edge_cache_dir" --env "FUNCTIONS=$functions" --workdir /functions --entrypoint /bin/sh \
    -v "$scratch/supabase/functions:/functions:ro" -v "$edge_cache:$edge_cache_dir" \
    "$edge_image_id" -ec 'for name in $FUNCTIONS; do
      edge-runtime bundle --entrypoint "$name/bundle.js" --output /dev/null --timeout 30
    done'
done
echo "Edge Runtime resolved every bundle ($functions) with no network access"

printf '[]\n' > "$scratch/supabase/signing_keys.json"
supabase gen signing-key --workdir "$scratch" > "$scratch/keygen.log" 2>&1
docker network create --internal --opt com.docker.network.bridge.host_binding_ipv4=127.0.0.1 \
  "$project" >/dev/null
[[ $(docker network inspect "$project" --format '{{.Internal}}') == true ]]
python3 scripts/ci/synthetic-loopback.py "$project" > "$scratch/loopback.log" 2>&1 &
loopback_pid=$!

echo 'Starting Postgres, Auth, Kong, Storage and PostgREST'
excluded=realtime,imgproxy,mailpit,postgres-meta,studio,edge-runtime,logflare,vector,supavisor
supabase start --network-id "$project" --workdir "$scratch" --exclude "$excluded" \
  > "$scratch/start.log" 2>&1
kill -0 "$loopback_pid"

admin_db='postgresql://supabase_admin:postgres@127.0.0.1:54322/postgres?connect_timeout=5'
identity='select system_identifier::text from pg_control_system()'
host_identity=$(psql "$admin_db" -XAtq -v ON_ERROR_STOP=1 -c "$identity")
inside_identity=$(docker exec "$db" psql -XAtq -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -c "$identity")
[[ $host_identity =~ ^[0-9]+$ && $host_identity == "$inside_identity" ]]
git ls-files 'supabase/migrations/*.sql' | sed -E 's|.*/([0-9]+)_.*|\1|' > "$scratch/expected-migrations"
psql "$admin_db" -XAtq -v ON_ERROR_STOP=1 \
  -c 'select version from supabase_migrations.schema_migrations order by version' > "$scratch/applied-migrations"
diff -u "$scratch/expected-migrations" "$scratch/applied-migrations"
printf 'Host SQL matched the isolated Postgres instance. Verified %s migrations.\n' \
  "$(wc -l < "$scratch/applied-migrations")"

supabase status --workdir "$scratch" -o json > "$scratch/status.json" 2> "$scratch/status.log"
[[ $(jq -er .API_URL "$scratch/status.json") == "$api" ]]
publishable=$(jq -er '.PUBLISHABLE_KEY | select(length > 0)' "$scratch/status.json")
secret=$(jq -er '.SECRET_KEY | select(length > 0)' "$scratch/status.json")
printf '::add-mask::%s\n' "$secret"
printf '::add-mask::%s\n' "$publishable"
password=$(openssl rand -hex 24)
printf '::add-mask::%s\n' "$password"
printf "alter role nett_app with login password '%s';\n" "$password" | psql "$admin_db" -Xq -v ON_ERROR_STOP=1
# The billing function and the hourly jobs refuse to start without their settings: random secrets
# here, and the literal project id `synthetic`, used only so both are served and answer 401 to the
# probes below. No vault secret points pg_cron at the jobs route in this stack, so no job runs, and
# RevenueCat is never called.
webhook_auth=$(openssl rand -hex 24)
jobs_secret=$(openssl rand -hex 24)
revenuecat_key="sk_$(openssl rand -hex 16)"
printf '::add-mask::%s\n' "$webhook_auth" "$jobs_secret" "$revenuecat_key"
printf '%s\n' "NETT_DB_URL=postgresql://nett_app:$password@db:5432/postgres" \
  "NETT_PUBLIC_SUPABASE_URL=$api" "NETT_MCP_URL=$api/functions/v1/mcp" "NETT_APP_URL=$NETT_APP_URL" \
  "REVENUECAT_WEBHOOK_AUTH=$webhook_auth" "REVENUECAT_SECRET_KEY=$revenuecat_key" \
  "REVENUECAT_PROJECT_ID=synthetic" "JOBS_SECRET=$jobs_secret" \
  "DENO_DIR=$edge_cache_dir" \
  > "$scratch/edge.env"
curl -fsS --max-time 5 --header "apikey: $publishable" "$api/auth/v1/health" >/dev/null
echo 'Kong reached the synthetic Auth service'

supabase functions serve --network-id "$project" --workdir "$scratch" --env-file "$scratch/edge.env" \
  --import-map "$scratch/supabase/functions/deno.json" \
  > "$scratch/edge.log" 2>&1 &
edge_pid=$!

export NEXT_PUBLIC_SUPABASE_URL=$api NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=$publishable
export SUPABASE_SECRET_KEY=$secret DATABASE_URL=postgresql://nett_app:$password@127.0.0.1:54322/postgres
export E2E_BASE_URL=$NETT_APP_URL E2E_SUPABASE_URL=$api E2E_SUPABASE_SECRET_KEY=$secret
export E2E_SUPABASE_PUBLISHABLE_KEY=$publishable E2E_WORKERS=2
bun run build
(cd "$root/apps/web" && exec bunx --no-install next start -H 127.0.0.1 -p 3000) \
  > "$scratch/web.log" 2>&1 &
web_pid=$!

http_status() { curl --silent --max-time 5 --output /dev/null --write-out '%{http_code}' "$@" || true; }
# The web, then each of the six functions without its credential: every one answers 401.
ready() {
  endpoint_statuses="$(http_status "$NETT_APP_URL/sign-in") $(http_status --header "apikey: $publishable" "$api/functions/v1/mcp") $(http_status --header "apikey: $publishable" -X POST "$api/functions/v1/ingest") $(http_status --header "apikey: $publishable" "$api/functions/v1/app/v1/me") $(http_status --header "apikey: $publishable" -X POST "$api/functions/v1/statement-files") $(http_status --header "apikey: $publishable" -X POST "$api/functions/v1/billing/revenuecat") $(http_status --header "apikey: $publishable" -X POST "$api/functions/v1/jobs/hourly")"
  [[ $endpoint_statuses == '200 401 401 401 401 401 401' ]]
}
for _ in {1..45}; do
  if ready; then break; fi
  kill -0 "$edge_pid" "$web_pid" "$loopback_pid"
  sleep 2
done
ready
docker container inspect "$edge_cache" | jq -e \
  --arg image "$edge_image_id" --arg volume "$edge_cache" --arg destination "$edge_cache_dir" \
  '.[0] | .Image == $image and any(.Mounts[]; .Name == $volume and .Destination == $destination)' >/dev/null
echo 'Production web build and every edge route are ready'

# Every container attached to the disposable stack must have only that network and any
# Docker-published ports must be loopback. The two fallback listeners also bind loopback.
stack_ids=$(docker network inspect "$project" | jq -er '.[0].Containers | keys | .[]')
while read -r id; do
  docker container inspect "$id" | jq -e --arg network "$project" \
    '.[0] | (.NetworkSettings.Networks | keys == [$network]) and
      all((.NetworkSettings.Ports // {} | .[] | .[]?); .HostIp == "127.0.0.1")' >/dev/null
done <<< "$stack_ids"

echo '::group::Authenticated App API contracts and mixed-client cleanup'
app_api_status=0
bun scripts/ci/synthetic-app-api.ts > "$scratch/app-api.log" 2>&1 || app_api_status=$?
redact_sessions < "$scratch/app-api.log"
printf 'Authenticated App API probe exited %s\n' "$app_api_status"
echo '::endgroup::'

echo '::group::Synthetic browser journeys'
journey_status=0
PLAYWRIGHT_JSON_OUTPUT_FILE="$scratch/journeys.json" \
  bun run e2e --project=mobile --grep 'J16 refuses' --repeat-each=150 --reporter=list,json --trace off --output "$scratch/test-results" \
  > "$scratch/journeys.log" 2>&1 || journey_status=$?
redact_sessions < "$scratch/journeys.log"
echo '::endgroup::'
[[ $(psql "$admin_db" -XAtq -v ON_ERROR_STOP=1 -c 'select count(*) from nett.ai_budget_reservations') == 0 ]]
echo 'Zero paid AI reservations in the synthetic stack'
# DIAGNOSTIC, temporary: J16's limit test on mobile only, repeated; the full-suite counts do not apply.
exit "$journey_status"
jq -e '.stats | {expected, skipped, unexpected, flaky} |
  select(.expected == 83 and .skipped == 7 and .unexpected == 0 and .flaky == 0)' "$scratch/journeys.json"
exit "$app_api_status"
