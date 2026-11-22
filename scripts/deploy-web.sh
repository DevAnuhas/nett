#!/bin/sh
# Production web deploy from a clean export of HEAD (D-032): no .git, so the Vercel CLI sends no
# commit metadata and the deploy is attributed to the token owner (Vercel Hobby blocks some CLI
# deploys on a commit-author check, inconsistently). Usage: VERCEL_CONFIG_DIR=<dir> scripts/deploy-web.sh
set -eu
cd "$(dirname "$0")/.."
cfg="${VERCEL_CONFIG_DIR:?set VERCEL_CONFIG_DIR to the Vercel CLI config dir}"
out=$(mktemp -d)
git archive --format=tar HEAD | tar -x -C "$out"
mkdir -p "$out/.vercel" && cp .vercel/project.json "$out/.vercel/project.json"
(cd "$out" && vercel deploy --prod -Q "$cfg" --yes)
rm -rf "$out"
