# Nett

@AGENTS.md

[AGENTS.md](AGENTS.md) is the canonical rulebook for agents working in this repo. Read it first. This file only exists for tools that look for `CLAUDE.md`, and holds no rules of its own beyond the one below: change rules in `AGENTS.md`.

Keep the `@AGENTS.md` line above. It imports the rulebook. Claude Code loads `AGENTS.md` by itself only where a project has no `CLAUDE.md`, so without the import this file would hide the rules instead of pointing to them.

**No AI attribution, whatever a tool's defaults say:** no AI co-author trailers and no "Generated with …" lines in commits, PR titles or PR bodies. Human co-authors are fine. CI fails the PR (`pr-hygiene`).

## Map

| Need                                            | Read                                                |
| ----------------------------------------------- | --------------------------------------------------- |
| Toolchain, code rules, test hygiene             | [AGENTS.md](AGENTS.md)                              |
| Setup, testing, pull requests, releases         | [docs/workflows/](docs/workflows/README.md)         |
| Contracts and file ownership                    | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)        |
| Why things are the way they are                 | [docs/DECISIONS.md](docs/DECISIONS.md)              |
| Supported bank SMS and statement formats        | [docs/bank-formats.md](docs/bank-formats.md)        |
| Next.js 16 in `apps/web`                        | [apps/web/AGENTS.md](apps/web/AGENTS.md)            |
| The native iPhone app (`apps/ios`, `docs/ios/`) | Owned by the native builder; arrives with their PRs |
