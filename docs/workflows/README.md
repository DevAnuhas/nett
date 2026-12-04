# Contributor workflows

How work moves through Nett, from a fresh clone to production. Code rules are in [AGENTS.md](../../AGENTS.md), contracts in [ARCHITECTURE.md](../ARCHITECTURE.md), reasons in [DECISIONS.md](../DECISIONS.md).

- [Development](development.md): repo map, local setup, the loop, sizing, ownership, money, product and privacy boundaries, disk.
- [Testing](testing.md): the test matrix, the commands that run it, and what CI does and does not run on a PR.
- [Pull requests](pull-requests.md): the title format and its check, squash merges, the template, review.
- [Releases](releases.md): the web release order, gates and rollback; the native app's separate path.
- [Domain cutover](domain-cutover.md): moving sign-in email to Resend and the address to nettledger.com, for the owner and Anik; the one command, checks and rollback.
- [History migration](history-migration.md): the one-time rewrite of commit messages and how to resume after it.
