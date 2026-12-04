#!/bin/sh
# Production web deploy from a clean export of HEAD (D-032): no .git, so the Vercel CLI sends no
# commit metadata and the deploy is attributed to the token owner (Vercel Hobby blocks some CLI
# deploys on a commit-author check, inconsistently). Usage: VERCEL_CONFIG_DIR=<dir> scripts/deploy-web.sh
#
# After a successful deploy it starts the post-deploy acceptance run (D-037) for the deployed commit,
# once the repo has its e2e secret. NETT_SKIP_E2E=1 skips it; failing to start it never fails the deploy.
#
# The build gets NETT_BUILD_ID=<commit>: the service worker's version (D-063). The archive has no .git,
# so the build could not ask git for it.
set -eu
cd "$(dirname "$0")/.."
cfg="${VERCEL_CONFIG_DIR:?set VERCEL_CONFIG_DIR to the Vercel CLI config dir}"
sha=$(git rev-parse HEAD)
out=$(mktemp -d)
git archive --format=tar HEAD | tar -x -C "$out"
mkdir -p "$out/.vercel" && cp .vercel/project.json "$out/.vercel/project.json"
(cd "$out" && vercel deploy --prod -Q "$cfg" --yes --build-env NETT_BUILD_ID="$sha")
rm -rf "$out"

start_e2e() { gh workflow run e2e-production.yml --ref main -f sha="$sha"; }
by_hand="gh workflow run e2e-production.yml --ref main -f sha=$sha"
if [ "${NETT_SKIP_E2E:-}" = 1 ]; then
  echo "post-deploy e2e: skipped (NETT_SKIP_E2E=1)"
elif ! gh secret list 2>/dev/null | grep -q '^E2E_SUPABASE_SECRET_KEY[[:space:]]'; then
  echo "post-deploy e2e: not configured (D-037). Run the journeys by hand: bunx playwright test"
elif ! git branch -r --contains "$sha" | grep -q .; then
  echo "post-deploy e2e: $sha is not pushed, so CI cannot check it out. Push it, then: $by_hand" >&2
elif start_e2e; then
  echo "post-deploy e2e: started for $sha (gh run list --workflow e2e-production.yml)"
else
  echo "post-deploy e2e: could not start it; run: $by_hand" >&2
fi
