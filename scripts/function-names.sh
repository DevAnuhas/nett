#!/bin/sh
# The Edge Functions: one per folder in supabase/functions that has an index.ts (`_shared` and other
# underscore folders are not functions). The one list the bundler and the CI journeys read, so a new
# function is bundled and served everywhere without editing a list.
set -eu
cd "$(dirname "$0")/.."
for entry in supabase/functions/*/index.ts; do
  name=${entry#supabase/functions/}
  name=${name%/index.ts}
  case "$name" in _*) continue ;; esac
  printf '%s\n' "$name"
done
