# History migration

The repository's commit messages were rewritten to the `type(scope): description` format once, on 4 December 2026. This page says what changed, what did not, and how to carry on from a checkout made before it.

## What was rewritten, and why

- **Scope:** 588 commits, every commit reachable from any branch. That covered 49 branches on GitHub and every local branch of the working checkouts.
  - 28 commits already had a conforming subject and kept their message unchanged.
  - Every other commit got a new subject, with its original message kept word for word as the body. Co-author lines stay.
- **Changed:** commit messages, and so every commit's SHA.
- **Identical:** every tree (the files at every commit), every author and committer with their timestamps, and the topology (parents, merges, roots and first-parent chains).
- **Verified twice:** by the orchestrator's check and by an independent checker written separately. Both compared every old and new commit and every branch tip. The diffs of the three open pull requests (#27–#29) were byte-identical before and after.
- **Why:** squash merges make each PR title the subject on `main`, and the older subjects had no consistent shape. A single format makes the history searchable by area and type. It is the format the `pr-title` check now holds new PRs to ([pull-requests.md](pull-requests.md)).

Nothing was deployed by the rewrite. Vercel isn't connected to the repository, and the CI workflow was paused while the stale branches were pushed. It was on again when `main` and the open pull-request branches went out, so each got a fresh CI run.

## Old SHAs

The map from each old SHA to its new one is kept privately by the owner, not in this repo, together with a verified backup of the old history. SHAs quoted in older PRs, issues, decisions and docs refer to the old history. Ask the owner when one needs translating.

## What GitHub keeps

- **Pull request refs.** GitHub keeps `refs/pull/<n>/head` for every pull request, and they can't be pushed to or deleted. For the closed and merged PRs #1–#26 they still point at the old commits, so those commits stay on GitHub. For the open PRs the ref followed the rewritten branch.
- **Old commits by SHA.** An old commit that a PR ref still reaches stays viewable at `/commit/<old sha>`, marked as not on any branch. Only GitHub Support can purge it.
- **History that quotes SHAs.** These keep the old SHAs, and their links keep working:
  - PR timelines ("merged commit …", "force-pushed from … to …")
  - review and commit comments
  - issue and PR text
  - docs that cite an old SHA
- **Actions.** Past runs, logs, artifacts and check results stay attached to the old SHAs. The new SHAs started with no checks.
- **Signatures.** 22 commits that GitHub signed (web merges) lost their signature and no longer show Verified. The signed originals are in the private backup.
- **The backup tag.** `backup/main-before-redate` (an earlier re-dating of history) was left as it is, so that older graph stays reachable.

## Resuming from an older checkout

Branches on GitHub were moved to the rewritten history in place. Because the trees are identical, only branch pointers have to move. Never use `git reset --hard` to resume: it throws away uncommitted work and isn't needed. In a checkout made before 4 December 2026, fetch first:

```sh
git fetch --prune origin   # remote branches move to the new history; refs of branches deleted on GitHub go
```

Then take each local branch through the first case that fits it.

1. **Level with its GitHub branch, no commits of its own.** Move the pointer only. The index and files stay as they are, so `git status` shows the same changes as before.

   ```sh
   git switch <branch>
   git rev-parse HEAD 'origin/<branch>@{1}'   # the same SHA twice means level; otherwise use case 2
   git reset --soft origin/<branch>
   ```

   `origin/<branch>@{1}` is where the remote branch pointed before the fetch, as long as it has moved only once since. If the branch was behind its GitHub branch, `reset --soft` would leave the newer commits' changes staged in reverse, and committing them would undo that work. That is why this case needs the check.

2. **Still on GitHub, but behind it or with commits that never reached it.** Replay your own commits, if any, onto the new history:

   ```sh
   git switch <branch>
   git rebase --autostash --fork-point origin/<branch>
   ```

   `--fork-point` finds the old commit your branch was built on in the reflog of `origin/<branch>`, however many fetches ago. Commits already on GitHub are skipped, because their changes are identical. `--autostash` sets uncommitted changes aside and puts them back, unstaged.

3. **Never pushed, or deleted on GitHub.** This covers a feature branch you never pushed and a branch whose remote ref the fetch pruned. If its pull request was merged, its work is already on `main` and there is nothing to resume. Otherwise, replay it onto `main` like this:

   ```sh
   git switch <branch>
   git rebase --autostash --fork-point origin/main
   ```

   This also brings the branch up to date with `main`, so resolve any conflicts as in any rebase.

A rebase replays a branch's own merge commits as plain commits. After resuming, `git merge-base origin/main HEAD` must print a commit. If it prints nothing, the branch is still on the old history.

These cases were tested on a synthetic repository whose messages were rewritten the same way:

- a branch level with its remote, with staged and unstaged work;
- a branch behind its remote;
- a branch ahead of its remote, with a clean tree and with a dirty one;
- a remote that moved again between two fetches;
- a branch that was never pushed;
- a branch whose remote was deleted.

## Recovery

Backups of the old history (a verified bundle of every branch, and each branch's old SHA) are kept privately by the owner. If something on the new history looks wrong, stop, don't force-push over it, and ask the owner. The trees are identical, so nothing in the code itself has to be recovered; at most, a branch pointer is put back.
