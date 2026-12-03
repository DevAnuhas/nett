#!/bin/sh
# Unsigned device build of the nett app and its extensions (docs/ios/ARCHITECTURE.md §12, §13).
#
#   apps/ios/scripts/build-unsigned.sh            build, fail on any warning, delete DerivedData
#   KEEP_DERIVED_DATA=1 apps/ios/scripts/build-unsigned.sh   keep apps/ios/build for inspection
#
# Disk on the build Mac is tight, and several worktrees may build at once. So the script:
# - refuses to start under 15 GB free (MIN_FREE_GB),
# - takes a machine-wide lock (one xcodebuild at a time across worktrees; stale after 45 min),
# - keeps DerivedData inside this worktree (apps/ios/build) with the index store off,
# - deletes it afterwards unless KEEP_DERIVED_DATA=1.
# Never signs: CODE_SIGNING_ALLOWED=NO.
set -eu

root=$(cd "$(dirname "$0")/../../.." && pwd)
ios="$root/apps/ios"
lock="${NETT_IOS_BUILD_LOCK:-$HOME/.cache/nett-ios-xcodebuild.lock}"
min_free_gb="${MIN_FREE_GB:-15}"
log="$ios/build/build.log"

free_gb() { df -g / | awk 'NR==2 { print $4 }'; }

if [ "$(free_gb)" -lt "$min_free_gb" ]; then
  echo "build-unsigned: only $(free_gb) GB free (< ${min_free_gb} GB). Not building." >&2
  exit 3
fi

mkdir -p "$(dirname "$lock")"
waited=0
until mkdir "$lock" 2>/dev/null; do
  # A lock older than 45 minutes belongs to a build that died: take it over.
  if [ -n "$(find "$lock" -maxdepth 0 -mmin +45 2>/dev/null)" ]; then
    echo "build-unsigned: removing a stale lock ($lock)" >&2
    rmdir "$lock" 2>/dev/null || true
    continue
  fi
  if [ "$waited" -eq 0 ]; then echo "build-unsigned: another worktree is building; waiting for $lock" >&2; fi
  waited=$((waited + 1))
  sleep 15
done
cleanup() {
  rmdir "$lock" 2>/dev/null || true
  if [ "${KEEP_DERIVED_DATA:-0}" != "1" ]; then rm -rf "$ios/build/DerivedData"; fi
}
trap cleanup EXIT INT TERM

# Re-check after waiting: someone else's build may have used the space.
if [ "$(free_gb)" -lt "$min_free_gb" ]; then
  echo "build-unsigned: only $(free_gb) GB free (< ${min_free_gb} GB). Not building." >&2
  exit 3
fi

mkdir -p "$ios/build"
status=0
xcodebuild -project "$ios/Nett.xcodeproj" -scheme Nett \
  -destination 'generic/platform=iOS' \
  -derivedDataPath "$ios/build/DerivedData" \
  CODE_SIGNING_ALLOWED=NO COMPILER_INDEX_STORE_ENABLE=NO \
  build >"$log" 2>&1 || status=$?

warnings=$(grep -cE '(: warning: |^warning: )' "$log" || true)
du -sh "$ios/build/DerivedData" 2>/dev/null | sed 's/^/build-unsigned: DerivedData /' >&2 || true
if [ "$status" -ne 0 ]; then
  grep -E '(: error: |^error: |BUILD FAILED)' "$log" | head -40 >&2
  echo "build-unsigned: FAILED (full log: $log)" >&2
  exit "$status"
fi
if [ "$warnings" -ne 0 ]; then
  grep -E '(: warning: |^warning: )' "$log" | sort -u | head -40 >&2
  echo "build-unsigned: $warnings warning(s); the app must build with none (log: $log)" >&2
  exit 4
fi
echo "build-unsigned: BUILD SUCCEEDED, 0 warnings ($(free_gb) GB free)"
