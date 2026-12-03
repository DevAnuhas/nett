# Development

How a change gets from an idea to production in Nett. Code rules (money, runtime-agnostic packages, data access, errors) are in [AGENTS.md](../../AGENTS.md); contracts and file ownership in [ARCHITECTURE.md](../ARCHITECTURE.md). This page does not repeat them.

## Repo map

| Path                    | What it is                                                                                                                                                     |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/web`              | Next.js 16 App Router PWA: screens, server actions, route handlers (cron, push). Read [apps/web/AGENTS.md](../../apps/web/AGENTS.md) before writing Next code. |
| `apps/ios`              | Native SwiftUI iPhone app. Not on main yet: the native builder owns it and it arrives through their PRs.                                                       |
| `packages/core`         | Pure domain logic, no IO: money, parsers, ledger, reconciliation, rules, questions, planning.                                                                  |
| `packages/server`       | Use-cases over Postgres through `withUser`/`audited`. Runs in Node (web) and Deno (functions).                                                                 |
| `packages/mcp`          | MCP tool definitions and handlers.                                                                                                                             |
| `supabase/migrations`   | SQL, one concern per file, named `YYYYMMDDHHMMSS_<name>.sql`.                                                                                                  |
| `supabase/functions`    | Edge functions `ingest` (SMS) and `mcp`, shipped as single-file bundles (D-027). The app API for the iPhone app joins them with the native PRs.                |
| `supabase/config.jsonc` | The local stack: API on 54321, Postgres on 54322, auth and email settings.                                                                                     |
| `e2e`                   | Playwright: acceptance journeys `jNN-*` and single-surface checks `sNN-*`.                                                                                     |
| `scripts`               | Deploy, function bundling, test databases, demo seed, Shortcut build, CI helpers (`scripts/ci`).                                                               |
| `shortcut`, `brand`     | The signed iPhone Shortcut ([shortcut.md](../shortcut.md)) and brand assets.                                                                                   |
| `docs`                  | Contracts, decisions, formats, these workflows, screenshots.                                                                                                   |

## Local setup

You need bun (the version in `package.json` `packageManager`), Node 24 or later, Docker, the Supabase CLI and Deno. The Vercel CLI and `gh` are only for releases.

```sh
bun install       # also points git at .githooks (the pre-push gate) and writes Deno types if deno is installed
bun run db:start  # bundles the edge functions, then starts the local Supabase stack
supabase status   # the local API URL and the publishable and secret keys
```

Put the web app's settings in `apps/web/.env.local` (gitignored; never commit it). The variables are listed in [ARCHITECTURE.md §8.7](../ARCHITECTURE.md#87-environment) and validated by `apps/web/src/env.ts`. For the local stack:

```sh
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<publishable key from supabase status>
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres
SUPABASE_SECRET_KEY=<secret key from supabase status>
```

Then `bun run dev` serves the app on http://localhost:3000. A loopback `DATABASE_URL` may use any role; anywhere else it must be `nett_app` (D-021), and `env.ts` refuses the rest.

- **UI work without a database:** `cd apps/web && NETT_UI_FIXTURES=1 bunx next dev -p 3217` serves synthetic fixtures (see [screenshots](../screenshots/README.md)).
- **Edge functions locally:** follow [supabase/functions/README.md](../../supabase/functions/README.md#local). Its env file lives outside the repo.

## The loop

1. **Inspect.** Read the ARCHITECTURE sections and decisions your change touches. `git fetch`, then look for an open PR or branch already doing it.
2. **Plan the contract first** when the change touches one: anything in the pinned-artefacts table at the top of ARCHITECTURE.md. Contract changes go through the orchestrator and land in the same PR as the code, with a `docs/DECISIONS.md` entry.
3. **Implement test-first.** A failing test, then the code that passes it. Synthetic fixtures only.
4. **Independent review**, sized by the tier below.
5. **Scoped commits and a PR.** One commit per completed task; the PR title is checked ([pull-requests.md](pull-requests.md)).
6. **Checks.** Local gates from [testing.md](testing.md), the pre-push hook, then CI green on the PR.
7. **Squash merge.**
8. **Release and verify in production** ([releases.md](releases.md)): the post-deploy journeys pass and you have seen the change itself work there.

## Size the process to the task

Pick a tier before starting and name it in the PR. If the work turns out riskier than it looked, move up a tier; never down.

| Tier   | Looks like                                                                                                                          | Process                                                                                                                                                        |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Small  | Copy, one style fix, one component, a bug with one cause, docs                                                                      | Checks for the touched surface. Self-review of the diff.                                                                                                       |
| Medium | A feature inside one package or screen                                                                                              | A short plan in the PR body. Full local gates. One independent review before merge.                                                                            |
| Large  | **Anything touching auth, money, migrations or reset.** Also RLS and data access, pinned contracts, the app API, cross-package work | A written plan before code. Full local gates plus the affected journeys locally. Independent review required before merge, by a reviewer who did not build it. |

Money means amount parsing, arithmetic, FX, splitting, matching or reconciliation. Reset means anything that deletes or rewrites an owner's data.

## Worktrees and ownership

- **One worktree per builder.** Branch from `origin/main`. Observed names: `build/<area>` for builder work, `integrate/<topic>` when several builder branches land together (CI runs on its pushes, D-028), `review/<topic>` for reviews, `native/<topic>` for the iPhone app.
- **File ownership** is in [ARCHITECTURE.md §2](../ARCHITECTURE.md#2-repository-layout-and-ownership). Edit only files you own. For anyone else's file, ask the orchestrator (contract change) or leave a `TODO(owner):` note and build against the pinned signature.
- **Shared numbering.** Take the next free number on your branch; whoever merges second renumbers and fixes every reference:
  - decisions: `D-NNN` in `docs/DECISIONS.md`;
  - journeys: `jNN` in `e2e/journeys/` (file name and test title);
  - migrations: `YYYYMMDDHHMMSS` must be unique. Check `origin/main` before naming. Rename only a migration that has never been pushed to any database; once applied anywhere, fix forward with a new migration.
- **Local resources.** One Supabase stack or one database port per builder. The default stack holds 54321 and 54322. `docker ps` lists the stacks and `nett-db-<port>` containers that are running and the ports they hold. For DB tests, take a free port with `scripts/test-db.sh <port>` ([testing.md](testing.md#db)). Never stop, reset or reuse a stack or container you did not start.
- **Conflicts.** Merge or rebase `origin/main` into your branch, keep both sides' tests, and rerun the full gates afterwards. When the conflict is a contract, the orchestrator decides. A conflict across two builders' branches is resolved on an `integrate/<topic>` branch.

## Money and ledger correctness

The rules in [AGENTS.md](../../AGENTS.md#code-rules) (integer minor units, `Money`, `money.ts`) hold everywhere. On top of them:

- **Formats.** Only the SMS templates and statement exports in [bank-formats.md](../bank-formats.md) are supported. A new bank or template is a parser plug-in with synthetic fixtures (ARCHITECTURE §4), never a special case in the engine.
- **One movement, one transaction.** An SMS, a manual entry, a receipt and the statement row for the same movement must end up as one transaction, with the others attached as evidence (ARCHITECTURE §5.1 and §5.2). Duplicate texts and files are recognised by fingerprint and never booked twice.
- **Exact reconciliation.** An import either reconciles to the cent or is held with the difference and the reason. Nothing is partially applied, and no tolerance is added to make a total agree.
- **Dated provenance.** Every amount traces to the originals it came from, with their dates: what was estimated from an SMS, and what a statement confirmed and when.
- **Synthetic only.** Fixtures, seeds, tests and screenshots use invented banks, merchants, people and amounts.

## Product decisions

- **What stands:** the owner's decisions on the dark palette (his "Deep forest" choice), the navigation, the full scope of the iPhone app, the Face ID choice and the widget decisions. Where one is recorded, its D-entry or `docs/ios/` page is the reference. Don't reopen them.
- **What is the owner's:** anything the owner has not said explicitly. Ask; never fill the gap with a builder's default.
- **Research:** it gives recommendations, not permission to add scope.
- **The owner's interaction rules,** which every change must meet:
  - every control says what it does;
  - a write is either undoable, with Undo offered for at least 8 seconds, or confirmed first with its consequence stated;
  - destructive actions ask for an explicit confirmation, styled as destructive.

  Where a screen doesn't meet these yet, fixing it is part of any change that touches it.

## Security and privacy

- **No real data.** Never put a real customer's or the owner's amounts, account numbers, identifiers, statements, credentials or secrets in prompts, commits, fixtures, screenshots or anything public.
- **Where secrets live:** Supabase secrets, Vercel env and untracked local env files (`.env*.local`, gitignored), plus the one CI secret the owner approved in D-037. Nowhere else.
- **Scoped access.** Agents get the narrowest access the task needs: MCP scopes, a dedicated runtime role, no superuser URLs outside localhost.
- **Truthful claims.** The product, its docs and its PRs only claim what is built and verified.

## Disk hygiene

- After verifying, remove what you can rebuild: `.next`, `playwright-report`, `test-results`, native build output.
- Run one heavy build at a time (Next production build, the iOS app, Playwright with both browsers) and agree on it with whoever else is building.
- Check free space with `df -h /`. **Below 15 GB free, stop and report**, the rule the native builder already follows.
- Never delete another active worktree or its dependencies (`node_modules`, build caches, simulators) without agreeing it with its owner.
