#!/bin/bash
# The iPhone app on simulators (apps/ios/NettUITests): every screen captured on each phone, in
# light and dark, at the default and the largest text size, and the interaction tests in two of
# those variants.
#
# Screens are captured from the host: the app is launched on a screen by name (the debug preview,
# synthetic in-memory data; apps/ios/NettUITests/screens.txt), the script waits for the app to say
# the screen is ready, and `simctl io` takes the picture, a few seconds a screen. The interaction
# tests (keyboard and back paths, the tab bar, gestures) run through XCUITest, which costs about a
# minute a launch, so they run in two variants: the 390 pt phone in light at the default size, and
# the small phone in dark at the largest size.
#
# Output: <out>/<phone>-<appearance>-<text size>/<screen>.png. A failing run is reported with its
# log tail and fails the script once everything has run, so one failure never hides the others.
#   REGULAR=<udid> SMALL=<udid> bash scripts/ci/ios-screens.sh <out>
set -uo pipefail
out=$1
mkdir -p "$out/results"
products=apps/ios/build/DerivedData/Build/Products
app="$products/Debug-iphonesimulator/Nett.app"
bundle=com.arnoandco.nett
# The test run build-for-testing wrote: both phones run from it, so neither touches the build.
testrun=$(ls $products/*.xctestrun 2>/dev/null | head -1)
if [ -z "$testrun" ] || [ ! -d "$app" ]; then
  echo "::error::No built app or .xctestrun file: did build-for-testing run?"
  exit 1
fi
screens=$(grep -v -e '^#' -e '^[[:space:]]*$' apps/ios/NettUITests/screens.txt)

screen_count=$(printf '%s\n' "$screens" | wc -l | tr -d ' ')

# Each screen: launch the preview on it, wait for the file the app writes once the screen is open
# and has settled (NettKit `PreviewRoute.readyMarkerName`, in the app's tmp/), then capture. A screen
# that never says it is ready is reported and not captured, so the evidence never holds iOS's launch
# screen in its place (9 Dec 2026: a blind wait of 3 s caught it in about one capture in twelve).
capture_screens() {
  local udid=$1 variant=$2 status=0 container
  # Looked up for each variant, not once per phone: the interaction tests between variants install
  # the app again, and iOS does not promise the container keeps its path across an install.
  if ! container=$(xcrun simctl get_app_container "$udid" "$bundle" data) || [ -z "$container" ]; then
    echo "::error::$variant: no data container for $bundle"
    return 1
  fi
  local marker="$container/tmp/nett-preview-ready"
  mkdir -p "$out/$variant"
  for screen in $screens; do
    rm -f "$marker"
    if ! xcrun simctl launch --terminate-running-process "$udid" "$bundle" --nett-tab-preview --nett-preview-open "$screen" >/dev/null; then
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
    if ! xcrun simctl io "$udid" screenshot --type=png "$out/$variant/$screen.png" >/dev/null 2>&1; then
      echo "::error::$variant: $screen could not be captured"
      status=1
    fi
  done
  xcrun simctl terminate "$udid" "$bundle" >/dev/null 2>&1 || true
  local captured
  captured=$(find "$out/$variant" -maxdepth 1 -name '*.png' | wc -l | tr -d ' ')
  if [ "$captured" != "$screen_count" ]; then
    echo "::error::$variant: $captured screenshots for $screen_count screens"
    status=1
  fi
  return $status
}

run_device() {
  local device=$1 udid=$2 status=0
  xcrun simctl install "$udid" "$app" || return 1
  for appearance in light dark; do
    for size in large accessibility-extra-extra-extra-large; do
      local text=default
      [ "$size" = large ] || text=largest
      local variant="$device-$appearance-$text"
      xcrun simctl ui "$udid" appearance "$appearance"
      xcrun simctl ui "$udid" content_size "$size"
      if capture_screens "$udid" "$variant"; then
        echo "$variant: $screen_count screens"
      else
        status=1
        echo "::error::$variant: not every screen was captured"
      fi
      case "$variant" in
        regular-light-default | small-dark-largest) ;;
        *) continue ;;
      esac
      if TEST_RUNNER_NETT_SCREENSHOT_DIR="$out" TEST_RUNNER_NETT_SCREENSHOT_VARIANT="$variant" \
        xcodebuild test-without-building -xctestrun "$testrun" \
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

run_device regular "$REGULAR" >"$out/regular.summary" 2>&1 &
regular=$!
run_device small "$SMALL" >"$out/small.summary" 2>&1 &
small=$!
status=0
wait $regular || status=1
wait $small || status=1
cat "$out/regular.summary" "$out/small.summary"
exit $status
