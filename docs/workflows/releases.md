# Releases

Merging to `main` deploys nothing. A release is a deliberate run of the steps below, from a clean checkout of a pushed `main` commit. Production targets (Supabase project, Vercel project, domain) are in [ARCHITECTURE.md §12](../ARCHITECTURE.md#12-deploy).

## Web

### Gates

A release goes out only when:

- every PR in it had the review its size requires ([pull-requests.md](pull-requests.md#review));
- the owner has approved any product decision in it;
- CI is green on the `main` commit being released.
- **the full journey suite passed locally on a production build of that exact commit**: `next build` then `next start` (not `next dev`), against a full local stack with edge functions, both projects. Per-branch runs don't count: on 4 Dec every branch's journeys were green, yet the combined commit hung in production. Prefetching and `cacheComponents` only behave like Vercel in a production build.

It is done only when the post-deploy journeys pass.

### Order

Each step depends on the one before it, so the order is fixed:

1. **Database migrations.**

   ```sh
   supabase db push --linked --include-all
   ```

   Migrations go first, so each must work with the web app and functions that are still deployed: add first, remove only in a later release once nothing reads the old shape.

2. **Edge functions.**

   ```sh
   bun run deploy:functions   # rebuilds the bundles, then deploys ingest and mcp (D-027, D-029)
   ```

   A changed secret goes in with `supabase secrets set` before the deploy ([supabase/functions/README.md](../../supabase/functions/README.md)). The app API function arrives with the native PRs, with its own deploy line.

3. **Auth settings**, only if they changed: the email templates and limits per [email.md](../email.md) (dry run first, then `--apply`).

4. **Web app.**

   ```sh
   VERCEL_CONFIG_DIR=<your Vercel CLI config dir> scripts/deploy-web.sh
   ```

   It deploys a `git archive` of `HEAD` (D-032), then starts `e2e-production.yml` for that commit (D-037). `HEAD` must be pushed or CI cannot check it out; the script says so and prints the command to start the run by hand.

5. **Post-deploy journeys.** Follow the run with `gh run list --workflow e2e-production.yml`. If it was not started: `gh workflow run e2e-production.yml --ref main -f sha=<deployed commit>`.

6. **See the change itself work in production**, signed in, on the device sizes it affects.

### When the journeys go red

1. **Roll the web app back first:** Vercel's Instant Rollback restores the previous production deployment.
   - Find the last good deployment with `vercel ls <project> --prod`.
   - Roll back with `vercel rollback <previous deployment URL> --scope <team>`. Without `--scope` the CLI may answer "Deployment belongs to a different team".
   - On the Hobby plan, `rollback` only goes back one deployment, and refuses with a 402 if the good one is further back. Use `vercel promote <good deployment URL> --scope <team>` instead.
   - Then check that production serves the old build. Probe a route the bad release changed; the deployment list alone isn't proof.
2. **After a rollback, the next deploy needs a promote.** Once production has been rolled back, a later `vercel deploy --prod` (what `deploy-web.sh` runs) builds but doesn't take the production domain. The post-deploy run then tests the old build.
   - After that deploy, run `vercel promote <new deployment URL> --scope <team>`.
   - Probe a route the release changed to confirm the new build is serving before you trust the post-deploy run. If the run started against the old build, cancel it and start it again.
3. **Then diagnose.**
   - A failed run keeps its Playwright report and traces for 7 days.
   - A run cancelled at its time limit uploads nothing. Use the deployment's runtime logs instead: `vercel logs -d <deployment id> --no-follow -j`.
4. **Fix forward if the database or functions are at fault.** A rollback covers the web app only:
   - Migrations are never rolled back in place. Fix forward with a new migration.
   - Functions: redeploy the previous good commit's bundles with `bun run deploy:functions` from a separate worktree at that commit.

## Native (iPhone app)

The native release is a separate workflow, owned by the native builder; its docs arrive in `docs/ios/` with their PRs. Until the owner says to proceed:

- nothing is signed;
- no simulator or platform runtimes are downloaded;
- nothing native is deployed.

After that, signing and distribution use only the Arno & Co team account the owner authorised.

## Rollback and history

Code that is already on `main` is undone with a `revert(scope): …` PR, squash-merged like any other. For the one-time rewrite of commit messages and how to resume or recover after it, see [history-migration.md](history-migration.md).
