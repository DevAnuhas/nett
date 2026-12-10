#!/bin/bash
# The iPhone app on one simulator (apps/ios/NettUITests): every screen captured in light and dark,
# at the default and the largest text size, and the interaction tests in one of those variants.
#
# The UI job runs this once per phone, each on its own runner. With both phones on one runner, one
# phone's captures and the other's tests slowed each other until the job reached its time limit
# (9 Dec 2026).
#
# Screens are captured from the host: the app is launched on a screen by name (the debug preview,
# synthetic in-memory data; apps/ios/NettUITests/screens.txt), the script waits for the app to say
# the screen is ready, and `simctl io` takes the picture, a few seconds a screen. The interaction
# tests (keyboard and back paths, the tab bar, gestures) run through XCUITest, which costs about a
# minute a launch, so each phone runs them in one variant: the 390 pt phone in light at the default
# size, and the small phone in dark at the largest size.
#
# Every simulator call has a time limit (NETT_SIM_CALL_SECONDS, 120 s; tests set it lower). A
# simulator that stops answering ends the run at once, keeping what was captured: on 9 Dec 2026 a
# launch hung for 24 minutes and held the job until its time limit. Each interaction test has one
# too (5 minutes, at most 10), so a hung test fails as itself.
#
# Output: <out>/<phone>-<appearance>-<text size>/<screen>.png, and <out>/<phone>.summary. A failing
# variant is reported with its log tail and fails the script once every variant has run, so one
# failure never hides the others.
#   PHONE=regular|small UDID=<udid> bash scripts/ci/ios-screens.sh <out>
set -uo pipefail
out=${1:?usage: PHONE=regular|small UDID=<udid> ios-screens.sh <out>}
phone=${PHONE:-}
udid=${UDID:-}
case "$phone" in
  regular) tested=regular-light-default ;;
  small) tested=small-dark-largest ;;
  *)
    echo "::error::PHONE must be regular or small, not '$phone'"
    exit 1
    ;;
esac
if [ -z "$udid" ]; then
  echo "::error::UDID must name the booted $phone simulator"
  exit 1
fi
call_limit=${NETT_SIM_CALL_SECONDS:-120}
mkdir -p "$out/results"
products=apps/ios/build/DerivedData/Build/Products
app="$products/Debug-iphonesimulator/Nett.app"
# The test run build-for-testing wrote.
testrun=$(ls $products/*.xctestrun 2>/dev/null | head -1)
if [ -z "$testrun" ] || [ ! -d "$app" ]; then
  echo "::error::No built app or .xctestrun file: did build-for-testing run?"
  exit 1
fi
# The bundle id the build carries, read from the app itself, so a change of id (the launch's new
# identity) never leaves the tour launching an app that is not installed.
if ! bundle=$(plutil -extract CFBundleIdentifier raw -o - "$app/Info.plist") || [ -z "$bundle" ]; then
  echo "::error::No CFBundleIdentifier in $app/Info.plist"
  exit 1
fi
screens=$(grep -v -e '^#' -e '^[[:space:]]*$' apps/ios/NettUITests/screens.txt)
screen_count=$(printf '%s\n' "$screens" | wc -l | tr -d ' ')

# Runs one simulator call and returns its status, or 124 once it has taken $call_limit seconds
# (the call is stopped).
bounded() {
  "$@" &
  local pid=$! start=$SECONDS
  while kill -0 "$pid" 2>/dev/null; do
    if [ $((SECONDS - start)) -ge "$call_limit" ]; then
      kill "$pid" 2>/dev/null
      wait "$pid" 2>/dev/null
      return 124
    fi
    sleep 0.2
  done
  wait "$pid"
}

# One simulator call, `xcrun simctl <args>`, with the time limit; <what> says what it was doing.
# Returns the call's status. A call with no answer in time ends the run (exit 3): the simulator
# will not answer the next one either, and the job keeps the screenshots already taken. The message
# goes to fd 3, the run's report (`run_phone`), so a caller that discards the call's own output
# never discards why the run stopped.
sim() {
  local what=$1 result
  shift
  bounded xcrun simctl "$@"
  result=$?
  if [ $result -eq 124 ]; then
    echo "::error::$what: the simulator stopped answering (no answer in ${call_limit}s); the run stops here" >&3
    exit 3
  fi
  return $result
}

# Each screen: launch the preview on it, wait for the file the app writes once the screen is open
# and has settled (NettKit `PreviewRoute.readyMarkerName`, in the app's tmp/), then capture. A screen
# that never says it is ready is reported and not captured, so the evidence never holds iOS's launch
# screen in its place (9 Dec 2026: a blind wait of 3 s caught it in about one capture in twelve).
capture_screens() {
  local variant=$1 status=0 container found
  # Looked up for each variant, not once per phone: the interaction tests install the app again,
  # and iOS does not promise the container keeps its path across an install. Written to a file,
  # not read with $(...): a hang inside $(...) would end only that subshell, not the run.
  found=$(mktemp)
  sim "$variant: finding the app's data" get_app_container "$udid" "$bundle" data >"$found"
  container=$(head -1 "$found")
  rm -f "$found"
  if [ -z "$container" ]; then
    echo "::error::$variant: no data container for $bundle"
    return 1
  fi
  local marker="$container/tmp/nett-preview-ready"
  mkdir -p "$out/$variant"
  for screen in $screens; do
    rm -f "$marker"
    if ! sim "$variant: opening $screen" launch --terminate-running-process "$udid" "$bundle" \
      --nett-tab-preview --nett-preview-open "$screen" >/dev/null; then
      echo "::error::$variant: $screen did not launch"
      status=1
      continue
    fi
    local tries=0
    while [ ! -e "$marker" ] && [ $tries -lt 60 ]; do
      sleep 0.5
      tries=$((tries + 1))
    done
    if [ ! -e "$marker" ]; then
      echo "::error::$variant: $screen never became ready"
      status=1
      continue
    fi
    sleep 1
    if ! sim "$variant: capturing $screen" io "$udid" screenshot --type=png "$out/$variant/$screen.png" >/dev/null 2>&1; then
      echo "::error::$variant: $screen could not be captured"
      status=1
    fi
  done
  sim "$variant: closing the app" terminate "$udid" "$bundle" >/dev/null 2>&1
  local captured
  captured=$(find "$out/$variant" -maxdepth 1 -name '*.png' | wc -l | tr -d ' ')
  if [ "$captured" != "$screen_count" ]; then
    echo "::error::$variant: $captured of $screen_count screens captured"
    status=1
  fi
  return $status
}

# Each variant's screens, and the interaction tests in this phone's tested variant.
run_phone() {
  local status=0
  # fd 3: the run's report (this function's output, the summary), whatever a call's output does.
  exec 3>&1
  if ! sim "$phone: installing the app" install "$udid" "$app"; then
    echo "::error::$phone: the app did not install"
    return 1
  fi
  for appearance in light dark; do
    for size in large accessibility-extra-extra-extra-large; do
      local text=default
      [ "$size" = large ] || text=largest
      local variant="$phone-$appearance-$text"
      if ! sim "$variant: setting the appearance" ui "$udid" appearance "$appearance" ||
        ! sim "$variant: setting the text size" ui "$udid" content_size "$size"; then
        echo "::error::$variant: the simulator refused the appearance or text size"
        status=1
        continue
      fi
      if capture_screens "$variant"; then
        echo "$variant: $screen_count screens"
      else
        status=1
        echo "::error::$variant: not every screen was captured"
      fi
      [ "$variant" = "$tested" ] || continue
      if TEST_RUNNER_NETT_SCREENSHOT_DIR="$out" TEST_RUNNER_NETT_SCREENSHOT_VARIANT="$variant" \
        xcodebuild test-without-building -xctestrun "$testrun" \
          -test-timeouts-enabled YES -default-test-execution-time-allowance 300 \
          -maximum-test-execution-time-allowance 600 \
          -destination "platform=iOS Simulator,id=$udid" \
          -only-testing:NettUITests -resultBundlePath "$out/results/$variant.xcresult" >"$out/$variant.log" 2>&1; then
        echo "$variant: UI tests passed"
      else
        status=1
        echo "::error::$variant: UI tests failed"
        grep -E "error: -\[|Test Case .* failed" "$out/$variant.log" | tail -40
      fi
    done
  done
  return $status
}

run_phone 2>&1 | tee "$out/$phone.summary"
exit "${PIPESTATUS[0]}"
