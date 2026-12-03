# Pull requests

Every change reaches `main` through a pull request that is squash-merged. The PR title and body become the commit on `main`, so both are written for someone reading `git log` a year from now.

## The title

```text
type(scope): description
type(scope)!: description
```

- **type** and **scope** come from one list, with a line on what each covers: [`scripts/ci/commit-scopes.ts`](../../scripts/ci/commit-scopes.ts). Exactly one of each. Pick the scope the change is mostly about. If a new area needs a scope, add it to that file in the same PR.
- **`!`** marks a real breaking contract change: something a deployed client or another builder's code relies on stops working as it did. Examples: an app API response the iPhone app reads, an MCP tool's input schema, a column the deployed web app still selects. A large or risky change that breaks no contract gets no `!`.
- **description** says what changed, in plain words: `fix(parsers): read alerts that carry two amounts`, `feat(settings): remove a device from its row`. Start lowercase unless the first word is a name (`ComBank`, `J14`, `MCP`).

The `pr-title` check ([scripts/ci/pr-title.ts](../../scripts/ci/pr-title.ts)) refuses:

- a missing, empty, unknown or second scope, or an unknown type;
- an uppercase type or scope;
- anything but one space after the colon;
- a `!` before the scope instead of after it;
- a trailing period, or a `(#N)` that GitHub adds by itself on squash;
- a subject on `main` longer than 72 characters: the title plus the ` (#N)` GitHub adds on squash, counted as a reader counts them (66 for PR #10–#99);
- merge subjects (`Merge pull request …`, `Merge branch …`) and GitHub's default `Revert "…"` title: write `revert(scope): …`.

Check a title before opening the PR:

```sh
PR_TITLE='fix(parsers): read alerts that carry two amounts' bun scripts/ci/pr-title.ts
```

Without `PR_NUMBER`, the local check assumes a three-digit PR number, so it is one character stricter than CI is for PRs #10–#99.

## Squash merge only

- The squash commit's subject is the PR title plus ` (#N)`; its body is the PR body. Merge commits and rebase merges are not used.
- **The PR body must be a clean summary.** No AI attribution lines, no generated-by footers, no pasted logs. Test output goes in as the commands and their result, not the transcript.
- Commits on your branch, including WIP ones, are not checked; the same format is preferred. Only the squash title must follow it.
- An `integrate/<topic>` branch (several builder branches landing together, D-028) goes to `main` as one PR with one title like any other.

## The body

[`.github/pull_request_template.md`](../../.github/pull_request_template.md) fills the body when the PR opens. Its sections:

| Section         | What goes there                                                                                      |
| --------------- | ---------------------------------------------------------------------------------------------------- |
| Summary         | What changed and why, in a few lines.                                                                |
| Size            | Small, Medium or Large ([development.md](development.md#size-the-process-to-the-task)).              |
| Owner decisions | Decisions of the owner's this relies on, and open questions for the owner. "None" is a valid answer. |
| Test evidence   | The commands you ran and their result: passed, failed, or not run and why.                           |
| Not verified    | What you could not check and what would check it, e.g. on a device or in production.                 |
| Rollback        | How to undo it. Say so when a migration or a data change makes a code revert insufficient.           |
| Decisions       | The `D-NNN` entries this adds, changes or follows.                                                   |

The template is bare headings on purpose: the body becomes the squash commit's body, so hidden prompts would end up in history. Fill each section in a line or two, write "None" where it applies, and keep it short; the reviewer reads the diff.

## Review

- **Small:** self-review of the diff and green checks.
- **Medium:** one independent review before merge.
- **Large** (anything touching auth, money, migrations or reset, and the rest listed in [development.md](development.md#size-the-process-to-the-task)): an independent review is required before merge, by a reviewer who did not build it. Findings are fixed in the PR or answered in it.

Merge only with every check green on the head commit, and only after the owner has answered the open questions the PR lists.

## What GitHub actually enforces

GitHub enforces these on `main` with a repository ruleset ("main: PR-only, squash, linear, checks"), active since 4 December 2026:

| Rule                       | Effect                                                                                                                                                                                 |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pull request required      | Changes reach `main` only through a PR, with no approvals required in this solo repository. Independent review for large changes is still required by this process, not by GitHub.     |
| Squash only                | The only allowed merge method (also set in the repository settings: merge commits and rebase merges are off; the squash subject is the PR title and the body is the PR body).          |
| Required checks            | `lint`, `typecheck`, `test-unit`, `migrations`, `test-db` and `build` must pass. None of them is path-filtered, so none is ever skipped. `pr-title` is added once it exists on `main`. |
| Linear history             | No merge commits on `main`.                                                                                                                                                            |
| No force-push, no deletion | `main` can't be rewritten or deleted.                                                                                                                                                  |
| Bypass                     | Nobody, the owner included.                                                                                                                                                            |

Nothing here is plan-blocked. Branch deletion after merge is on, and auto-merge is off.
