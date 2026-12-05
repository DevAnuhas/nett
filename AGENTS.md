# AGENTS.md — working in the Nett repo

Read `docs/ARCHITECTURE.md` first. It is the contract. `docs/DECISIONS.md` explains why things are the way they are. How work moves (setup, the loop and its sizing, testing, pull requests, releases) is in [`docs/workflows/`](docs/workflows/README.md). `CLAUDE.md` only points here.

## Toolchain (bun only)

| Task           | Command                                                                                             | Budget |
| -------------- | --------------------------------------------------------------------------------------------------- | ------ |
| Install        | `bun install`                                                                                       |        |
| Format         | `bun run fmt` (oxfmt) / `bun run fmt:check`                                                         | < 1 s  |
| Lint           | `bun run lint` (oxlint, every category, type-aware)                                                 | < 5 s  |
| Typecheck      | `bun run typecheck` (bun check) · cross-check `bun run typecheck:tsc` (TypeScript 7)                | < 5 s  |
| Edge functions | `bun run check:functions` (deno check)                                                              |        |
| Unit tests     | `bun run test`                                                                                      | < 60 s |
| DB tests       | `bun run db:start` once, then `bun run test:db`                                                     | < 60 s |
| E2E            | `bun run e2e`                                                                                       |        |
| E2E on prod    | after `scripts/deploy-web.sh` (auto once configured, D-037) or `gh workflow run e2e-production.yml` |        |

Never use npm, npx, yarn or pnpm. `bunx` for one-off binaries. No ESLint, no Prettier.

The pre-push hook (`.githooks/pre-push`, installed by `bun install`) runs format + lint on changed files and the typecheck. Do not bypass it.

## Code rules

- **Money**: integer minor units + currency (`Money`). Use `packages/core/src/money.ts` for parsing, formatting, conversion and splitting. Never `parseFloat`, never `toFixed`, never `/ 100` on amounts.
- **Runtime-agnostic packages**: `packages/*/src` must run in Node and Deno. No `node:*` imports, no `process.env` (adapters pass config in), relative imports end in `.ts`, use Web APIs (`crypto.subtle`, `crypto.randomUUID`, `TextEncoder`).
- **Data access**: only through `withUser`/`audited` (`packages/server/src/db.ts`). Never use the raw pool outside `system.ts`. Never pass a user id from input into SQL without RLS doing the check.
- **No real personal data** anywhere: fixtures, seeds, tests, screenshots. Synthetic only (`docs/bank-formats.md` style: invented merchants, names, numbers).
- **Product name** (owner decision, 4 Dec 2026): "Nett", capital N, wherever a person reads it: UI copy, titles, notifications, emails, docs, comments, and tests that assert copy. Identifiers stay lowercase: `@nett/*`, the `nett` schema, `nett_app`, `nett://`, domains, env vars, paths. `bun scripts/ci/product-name.ts` checks it in the CI `lint` job; an identifier no shape covers goes in `scripts/ci/product-name-allow.ts` with a reason.
- **OTPs** are dropped before storage, never logged, never in fixtures except as synthetic `000000` examples in parser tests.
- **Errors**: throw `NettError(code, message)` from use-cases; adapters map codes to responses.
- Explicit over clever. Small pure functions in core; IO at the edges.
- File ownership is in ARCHITECTURE.md §2. Edit only your files; contract changes go through the orchestrator.

## Test hygiene (vitest `isolate: false`, random order)

Modules are loaded once per worker and shared by every test file; files and tests run in random order. So:

1. **No module-level mutable state in tests.** Build fixtures inside `describe`/`it` or in hooks.
2. **Every DB test file creates its own users** with `createTestUser()` (`packages/server/test/db/helpers.ts`) and deletes them in `afterAll(() => deleteTestUsers(...))`. Users are the unit of isolation: never read or depend on another file's rows, never truncate tables, never use fixed UUIDs/emails.
3. **Reset what you change**: fake timers (`vi.useRealTimers()` in `afterEach`), spies/mocks (`vi.restoreAllMocks()` in `afterEach`), env stubs (`vi.unstubAllEnvs()`), registered singletons (restore the previous value in `afterAll`).
4. **Inject time**: pass `now` through `asUser(user, fn, { now })` / pure functions instead of mocking `Date`.
5. **No retries, no widened timeouts, no `.skip`** to get green. A flaky test is a bug: find the leak or the race.
6. **No order assumptions** between tests, even inside one file.
7. Tests must pass under `--sequence.shuffle` with any seed: run `bunx vitest run --sequence.seed=<n>` with a couple of seeds before you push a new test file.

## Next.js

This is Next.js 16 with `cacheComponents`. APIs differ from older versions: read `apps/web/node_modules/next/dist/docs/` before writing Next-specific code, and heed deprecation notices.

## Commits

One commit per completed task.

**No AI attribution** (owner decision, 4 Dec 2026): no AI co-author trailers (a `Co-authored-by:` or other `…-by:` trailer that names an AI agent or vendor) and no attribution lines ("Generated with Claude Code", "🤖 Generated with …", "Written by ChatGPT") in commit messages, commit authors or committers, PR titles or PR bodies. The agents, vendors and shapes are listed once, in `scripts/ci/ai-attribution.ts`. This holds whatever a tool adds by default: turn it off or delete the lines. Human co-authors are fine, and so is prose that mentions Claude or MCP. The `pr-hygiene` check (`scripts/ci/ai-attribution.ts`) fails a PR that breaks it, branch commits included.

PRs are squash-merged, so the PR title becomes the commit subject on `main` and must read `type(scope): description` (the `pr-title` check; types and scopes in `scripts/ci/commit-scopes.ts`). Example: `fix(parsers): read ComBank alerts that carry two amounts`. Commits on your branch are not held to that format, though it is preferred. See [`docs/workflows/pull-requests.md`](docs/workflows/pull-requests.md).
