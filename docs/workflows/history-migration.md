# History migration

The repository's commit messages were rewritten to the `type(scope): description` format once, on <!-- orchestrator fills: date -->. This page says what changed, what did not, and how to carry on from a checkout made before it.

## What was rewritten, and why

<!-- orchestrator fills: counts of commits and branches rewritten, and the cutover date -->

- **Changed:** commit messages only.
- **Identical:** every tree (the files at every commit), every author and committer, every date, and the topology (parents and merges).
- **Why:** squash merges made each PR title the subject on `main`, and the older subjects had no consistent shape. A single format makes the history searchable by area and type, and it is the format the `pr-title` check now holds new PRs to ([pull-requests.md](pull-requests.md)).

Because only messages changed, every commit has a new SHA.

## Old SHAs

<!-- orchestrator fills: how the owner looks up an old SHA, without naming where the map is kept -->

The map from each old SHA to its new one is kept privately by the owner, not in this repo. SHAs quoted in older PRs, issues and docs refer to the old history; ask the owner when one needs translating.

## What GitHub keeps

<!-- orchestrator fills: what was checked on GitHub after the cutover -->

Pull requests keep their refs (`refs/pull/<n>/head`) and their old commits. Closed and merged PRs still show their history and diffs on GitHub, even though those commits are no longer on any branch.

## Resuming from an older checkout

<!-- orchestrator fills: the exact commands, tested on a real pre-cutover checkout -->

Branches were moved to the rewritten history in place. In a checkout made before the cutover:

1. Commit or set aside your work. Don't use `reset --hard` to get there.
2. Fetch, and let your local branches follow the moved remote branches.
3. A branch with commits that never reached the remote is carried onto the new history commit by commit, matching its old base by tree.

## Recovery

<!-- orchestrator fills: who to ask and what to give them -->

Backups of the old history are kept privately by the owner. If something on the new history is wrong, stop, don't force-push over it, and ask the owner; the trees are identical, so nothing in the code itself has to be recovered.
