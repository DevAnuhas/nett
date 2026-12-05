# Testing

What runs where, with the commands actually used. Test hygiene under `isolate: false` and random order (own users per DB file, reset what you change, inject time, no retries or skips, several seeds before pushing a new file) is in [AGENTS.md](../../AGENTS.md#test-hygiene-vitest-isolate-false-random-order). Read it before writing a test.

## The matrix

| Kind                | Command                                                            | Notes                                                                                                                     |
| ------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| Unit                | `bun run test`                                                     | Vitest projects `core`, `server-unit`, `mcp-unit`, `web`. Modules shared across files, files and tests shuffled.          |
| DB                  | `bun run test:db`                                                  | Projects `server-db`, `mcp-db` against Postgres with every migration applied. [Below](#db).                               |
| Edge functions      | `bun run check:functions`                                          | `deno check` of `ingest` and `mcp`. Needs `bun run deno:types` once (`bun install` runs it when Deno is installed).       |
| Web e2e             | `bun run e2e`                                                      | Playwright against a running app. [Below](#web-e2e).                                                                      |
| Production journeys | `e2e-production.yml`                                               | The same journeys against production after `scripts/deploy-web.sh` ([releases.md](releases.md)).                          |
| Native              | `apps/ios/scripts/build-unsigned.sh` (arrives with the native PRs) | Proves the app compiles without signing. It is **not** a device test; signed device acceptance is a separate, later step. |
| Format, lint, types | `bun run fmt:check`, `bun run lint`, `bun run typecheck`           | oxfmt, oxlint (every category, type-aware), `bun check`. `bun run typecheck:tsc` is the TypeScript 7 cross-check (D-011). |

To replay an order, pass a seed: `bun run test --sequence.seed=9`. A new test file must pass with several seeds before you push.

## DB

`bun run test:db` reads `NETT_TEST_DATABASE_URL` and defaults to the local stack's Postgres on 54322 (`bun run db:start`). Each builder uses their own database so runs never share rows or ports:

```sh
port=<a port nothing holds>  # docker ps lists the ports in use
scripts/test-db.sh "$port"   # a fresh Postgres with every migration applied; rerun to reset it
export NETT_TEST_DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:$port/postgres"
bun run test:db --sequence.seed=9
bun run test:db --sequence.seed=99
```

The container is named `nett-db-<port>`; remove yours with `docker rm -f nett-db-<port>` when you are done, and only yours.

## Web e2e

The journeys run on two Playwright projects: `mobile` (iPhone 15 profile, WebKit, 390×844) and `desktop` (Chromium, 1440×900). No retries: a journey that needs one has a bug. Each journey creates and deletes its own users through the Auth Admin API.

A journey that needs a second browser (another person, a copied cookie, another device) takes it from the `otherBrowser` fixture, never from `browser.newContext()`. The fixture closes every context it opened when the test ends, passed or failed. A context left open stays in the worker's browser and slows every later test in it (D-116). A unit test fails on any `newContext(` under `e2e/` outside `e2e/support/fixtures.ts`.

Locally they need the full stack: the Supabase stack with its edge runtime serving the bundled functions, and the web app. Then:

```sh
bunx playwright install chromium webkit   # once
E2E_SUPABASE_URL=http://127.0.0.1:54321 E2E_SUPABASE_SECRET_KEY=<local secret key> bun run e2e
```

Inside the local stack, the functions reach Postgres at host `db`. The `supabase_db_<project>` container name doesn't resolve from the edge runtime. The env file is in [supabase/functions/README.md](../../supabase/functions/README.md).

`E2E_BASE_URL` defaults to http://localhost:3000. Every setting the journeys read is in `e2e/support/env.ts` and `playwright.config.ts`; a test keeps the production workflow passing all of them.

## Before you push

The pre-push hook (`.githooks/pre-push`) checks the format of the files you changed, lints them and typechecks the repo. Do not bypass it. Before opening a PR, also run what your change touches:

- always: `bun run fmt:check`, `bun run typecheck`, `bun run lint`, `bun run test`. Typecheck goes before lint, because it generates the Next route types that type-aware lint reads; on a fresh checkout, `bun run lint` fails without them;
- server, MCP or migrations: `bun run test:db` on your own database, with two seeds;
- edge functions or code they import: `bun run check:functions`;
- a journey's path, or a Large change: the affected journeys with `bun run e2e`.

## CI on pull requests

`.github/workflows/ci.yml` runs on every PR, and on pushes to `main` and `integrate/**` (D-028):

| Job          | What                                                                                                                                              |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lint`       | oxfmt check, the product-name check (`scripts/ci/product-name.ts`), oxlint with warnings denied                                                   |
| `typecheck`  | `bun run typecheck`, then `deno check` of the edge functions                                                                                      |
| `test-unit`  | `bun run test`                                                                                                                                    |
| `migrations` | applies every migration, in order, to a fresh Postgres                                                                                            |
| `test-db`    | `bun run test:db` in two shards (`test-db shard 1/2`, `2/2`), each against its own freshly migrated Postgres; `test-db` passes only when both did |
| `build`      | `bun run build` of the web app                                                                                                                    |

`.github/workflows/pr-title.yml` adds `pr-title` ([pull-requests.md](pull-requests.md#the-title)) and `.github/workflows/pr-hygiene.yml` adds `pr-hygiene` ([pull-requests.md](pull-requests.md#no-ai-attribution)). Each job fails past its time budget (D-019); there are no retries.

**No e2e runs on pull requests.** The journeys run locally and after each production deploy. A green PR says nothing about them.
