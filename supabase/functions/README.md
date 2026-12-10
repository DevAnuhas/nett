# Edge Functions: `ingest`, `mcp`, `app`, `billing`, `jobs` and `statement-files`

All are thin adapters. The logic lives in `packages/server/src/platform/ingest-http.ts` and `packages/mcp/src/server.ts`, tested in Node with real `Request`s (`bun run test:db`).

## Bundles (DECISIONS.md D-027)

The edge runtime only sees `supabase/functions/`, so each function ships as one file built from its `index.ts`:

```sh
bun run bundle:functions          # writes supabase/functions/<name>/bundle.js (gitignored) for every function
```

`config.jsonc` lists every function and points its `entrypoint` at its bundle; that list is the only one (`bun scripts/functions.ts` prints it): bundling, `deno check`, the deploy and the synthetic journeys all read it, and `scripts/ci/edge-functions.ts` fails CI when a script names functions by hand or a function's source isn't listed. Always rebuild before `serve` and `deploy`; a stale bundle runs old code. npm and URL dependencies stay external and resolve through `deno.json`.

## Environment

| Var                                                 | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NETT_DB_URL`                                       | **Required.** The runtime role `nett_app` through the pooler (D-021), e.g. `postgresql://nett_app.<ref>:<pw>@aws-0-ap-south-1.pooler.supabase.com:6543/postgres`. Never the injected `SUPABASE_DB_URL` (postgres bypasses RLS); the function refuses a URL whose user is not `nett_app`.                                                                                                                                                                                                                      |
| `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_SECRET_KEYS` | Injected by Supabase, never set: Storage uploads (statements, receipts via MCP) use the service-role key, and the PDF function accepts a key derived from it or from any of the project's secret keys (`SUPABASE_SECRET_KEYS`). Supabase refuses function secrets named `SUPABASE_*`, and the CLI leaves them out of a local env file, so `SUPABASE_SECRET_KEY` can't be set. Keep the legacy service-role key enabled: the app and MCP functions derive the PDF function's key from it, and Storage uses it. |
| `NETT_APP_URL`                                      | Web app URL for links in tool results.                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `NETT_PUBLIC_SUPABASE_URL`, `NETT_MCP_URL`          | Only when the runtime's `SUPABASE_URL` is not the public one (local stack: `http://127.0.0.1:54321`).                                                                                                                                                                                                                                                                                                                                                                                                         |
| `DEMO_USER_EMAIL`                                   | The demo workspace's account, as the web's: the app's "Explore the demo" (`POST /v1/demo/session`). Unset or not an address: the demo is off. Not an address: every function logs that at each cold start, never the value, and runs on.                                                                                                                                                                                                                                                                      |
| `REVENUECAT_WEBHOOK_AUTH`                           | `billing` only, **required there**: the exact `Authorization` value set in RevenueCat's webhook settings (e.g. `Bearer <random>`), 32+ characters. Compared in constant time; never logged.                                                                                                                                                                                                                                                                                                                   |
| `REVENUECAT_SECRET_KEY`                             | `billing` (and the hourly `jobs`), **required for `billing`**: a RevenueCat **v2** secret key (`sk_…`) with read access to customers and subscriptions and read-write access to customers (deletion). Never in the web app, `apps/mcp` or a test.                                                                                                                                                                                                                                                             |
| `REVENUECAT_PROJECT_ID`                             | `billing` (and `jobs`), **required for `billing`**: the RevenueCat project the key belongs to.                                                                                                                                                                                                                                                                                                                                                                                                                |
| `JOBS_SECRET`                                       | `jobs` only, **required there**: the bearer secret pg_cron sends (the vault's `nett_jobs_secret`), 32+ characters, no spaces.                                                                                                                                                                                                                                                                                                                                                                                 |
| `NETT_BILLING_ENFORCE`                              | `on` turns the subscription check on (docs/billing.md §4); anything else, unset included, leaves it off. Ships off. Today only `mcp` reads it (every tool call, and the AI gate).                                                                                                                                                                                                                                                                                                                             |

Production: `supabase secrets set NETT_DB_URL=… NETT_APP_URL=https://nett-ledger.vercel.app` (the secret keys are injected; a `SUPABASE_*` name is refused).

## Local

```sh
bun run bundle:functions
supabase functions serve --env-file <file outside the repo>
# env file: NETT_DB_URL=postgresql://nett_app:<pw>@db:5432/postgres (host `db` inside the stack network)
#           NETT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
#           NETT_MCP_URL=http://127.0.0.1:54321/functions/v1/mcp
# The CLI skips any SUPABASE_* name in the env file and injects the local stack's keys itself.
```

- Ingest: `POST http://127.0.0.1:54321/functions/v1/ingest` with `Authorization: Bearer nett_dev_…` and `{ "text", "sender", "received_at" }`.
- MCP: `http://127.0.0.1:54321/functions/v1/mcp` (Bearer `nett_pat_…` or an OAuth access token); metadata at `…/mcp/.well-known/oauth-protected-resource`.

## Deploy

The hosted bundler only reads the import map when it is passed explicitly, and refuses URL imports from cdn.sheetjs.com, so SheetJS is inlined into the bundles from the version pinned in bun.lock (see scripts/bundle-functions.sh).

```sh
bun run deploy:functions   # = bundle:functions && supabase functions deploy ingest mcp app billing jobs statement-files --use-api --import-map supabase/functions/deno.json
                           #   (every function config.jsonc lists: `bun scripts/functions.ts` prints them)
```

## Scheduled jobs and instant push (migration 20261202300003)

Once per environment, as `postgres`: enable `pg_cron` and `pg_net`, then

```sql
select vault.create_secret('https://nett-ledger.vercel.app', 'nett_app_url');
select vault.create_secret('<CRON_SECRET>', 'nett_cron_secret');
select nett.schedule_jobs();  -- idempotent: hourly tick at :07, push sweep every 5 minutes
```

New notifications ask `/api/push/dispatch` to run immediately; without pg_net or the secrets nothing is called and nothing fails.

## Billing (`supabase/functions/billing`)

The RevenueCat webhook (`docs/billing.md` §5, D-154). A thin adapter: authentication, limits, the once-per-event record, the RevenueCat reads and the audit live in `packages/server` (`billing/webhook-http.ts`, `billing.ts`), tested in Node with real `Request`s (`bun run test:db`). `POST /functions/v1/billing/revenuecat` only; requests arrive as `/billing/revenuecat`.

- **Before the first deploy:** apply `20261210120000_hourly_jobs.sql` and `20261210121000_billing.sql`, and set the three secrets (`supabase secrets set REVENUECAT_WEBHOOK_AUTH=… REVENUECAT_SECRET_KEY=… REVENUECAT_PROJECT_ID=…`). Without any of them the function refuses to start.
- RevenueCat › Integrations › Webhooks: the URL above, the same `Authorization` value, production and sandbox both (sandbox purchases unlock Nett, D-153).
- Answers are a status word only: `applied`, `ignored`, `duplicate`, `test` (200), `busy`, `unavailable` (503: RevenueCat retries), `invalid` (400), `too_large` (413), and a bare 401 for a wrong `Authorization`.

## Hourly jobs (`supabase/functions/jobs`, D-180)

The work that needs a vendor's key, so the key stays in the functions. A thin adapter: the runner (`packages/server/src/jobs/runner.ts`), the route (`jobs/http.ts`) and each area's jobs live in `packages/server`, tested in Node. `POST /functions/v1/jobs/hourly` with `Authorization: Bearer <JOBS_SECRET>`; requests arrive as `/jobs/hourly`.

- Each job runs in its own try with a 30 s budget and records a run in `nett.job_runs` (outcome, counts, an error code). Registered today: `billing.missed_renewals`, `billing.revenuecat_deletions`, `billing.prune_events`. Without the RevenueCat key and project, the first two record `skipped`.
- **Before the first deploy:** apply `20261210120000_hourly_jobs.sql`; set `JOBS_SECRET` (random, 32+ characters, no spaces; the function refuses to start without it) and, for billing's jobs, the RevenueCat key and project as above.
- **Schedule it, once, as postgres:** `select vault.create_secret('https://<project ref>.supabase.co/functions/v1', 'nett_functions_url');`, `select vault.create_secret('<JOBS_SECRET>', 'nett_jobs_secret');`, then `select nett.schedule_jobs();` (adds `nett-jobs-hourly` at :17). Without pg_net or the secrets, `nett.call_function` sends nothing.

## App API (`supabase/functions/app`)

The JSON API of the iPhone app (`docs/ios/ARCHITECTURE.md` §4, reference `docs/ios/API.md`). A thin adapter like `mcp`: auth, routing, limits, audit and every endpoint live in `packages/app-api` (`createAppApiHandler`), tested in Node (`bun run test`, `bun run test:db`). Bearer = the user's Supabase access token, verified against the JWKS (the same `NETT_PUBLIC_SUPABASE_URL` / `SUPABASE_URL` as `mcp`). One route takes no token: `POST /v1/demo/session`, which needs `DEMO_USER_EMAIL` and `SUPABASE_SECRET_KEY`. It is bundled and deployed with the others (`bun run bundle:functions`, `bun run deploy:functions`).

- Local: `GET http://127.0.0.1:54321/functions/v1/app/v1/me` with `Authorization: Bearer <access token>`. Requests reach the function as `/app/v1/...`.
- Needs migration `20261204210000_app_api.sql` (`nett.app_rate`, `nett.apns_tokens`) before deploy.
- Apply `20261207090000_apns_registration_session.sql` before deploying the session-bound push routes. Registration checks the initiating sign-in in the write and records its order as hashes without the owner ID. Recovered pending cleanup uses `DELETE /v1/push-tokens/:token?prior=true`, which only removes a previous sign-in's bindings. The default DELETE also removes the current sign-in's binding. Legacy writes during the migration affect unbound tokens only. APNs delivery is off.

## Statement files (`supabase/functions/statement-files`)

Reads PDF statements, and nothing else (`docs/learned-formats.md` §7.1, D-135): the web, the app API and MCP send it a PDF (and a locked one's password, in the body) and take back the table or why not. No database, storage or model. Every PDF is hostile, so it runs in a function of its own: a file that exhausts a worker (Supabase answers 546) can only fail other PDF reads, and the caller reads that as an unreadable PDF. Only this function carries `unpdf` (`npm:unpdf@2.2.3` in `deno.json`); `bundle:functions` fails if it reaches another bundle. The endpoint is `createStatementFilesHandler` (`packages/server/src/platform/statement-files-http.ts`), tested in Node.

- **Key**: callers present a key derived (HMAC-SHA-256 of a fixed label, `statement-files-key.ts`) from one of the project's secret keys, and the function accepts a key derived from any it holds (`env-parse.ts` `projectSecretKeys`): every entry of the injected `SUPABASE_SECRET_KEYS`, and the legacy `SUPABASE_SERVICE_ROLE_KEY`, never a key that looks public (a publishable key, or a JWT whose role is `anon`, is dropped whatever variable it came in). The app and MCP functions derive from the service-role key, so **the project's legacy service-role key must stay enabled**: without it every app and MCP PDF read is answered "try again", and Storage stops too. **The web's `SUPABASE_SECRET_KEY` (Vercel) must be one of the project's secret keys or the service-role key**, or every web PDF is answered "try again". Nothing new to set. Without any key the function answers 503, and every caller tells the person to try again.
- **Check the web's key before a release relies on it**, with the web's env in a mode-600 file outside the repo: `bun --env-file=<that file> scripts/statement-files-probe.ts`. It derives the key as the web does, sends no file, and prints only the status: `415` accepted, `401` the key matches none the function holds, `503` the function holds none. It never prints the key or the derived key.
- **Deploy**: with the others (`bun run deploy:functions`); the release gate deploys it. `verify_jwt` is off in `config.jsonc`: the key is checked by the function.
- Local: `POST http://127.0.0.1:54321/functions/v1/statement-files`, multipart `pdf` (and optional `password`), `Authorization: Bearer <derived key>`.
