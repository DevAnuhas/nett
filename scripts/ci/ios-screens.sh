#!/bin/bash
# The iPhone app on simulators (apps/ios/NettUITests): every screen captured on each phone, in
# light and dark, at the default and the largest text size, and the interaction tests in two of
# those variants.
#
# Screens are captured from the host: the app is launched on a screen by name (the debug preview,
# synthetic in-memory data; apps/ios/NettUITests/screens.txt) and `simctl io` takes the picture, a
# few seconds a screen. The interaction tests (keyboard and back paths, the tab bar, gestures) run
# through XCUITest, which costs about a minute a launch, so they run in two variants: the 390 pt
# phone in light at the default size, and the small phone in dark at the largest size.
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

capture_screens() {
  local udid=$1 variant=$2
  mkdir -p "$out/$variant"
  for screen in $screens; do
    xcrun simctl launch --terminate-running-process "$udid" "$bundle" --nett-tab-preview --nett-preview-open "$screen" >/dev/null
    # A cold launch on a busy runner can take several seconds to draw its first frame: at 3 s about
    # one capture in twelve showed iOS's launch screen instead (9 Dec 2026).
    sleep 8
    xcrun simctl io "$udid" screenshot --type=png "$out/$variant/$screen.png" >/dev/null 2>&1 || return 1
  done
  xcrun simctl terminate "$udid" "$bundle" >/dev/null 2>&1 || true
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
        echo "$variant: $(ls "$out/$variant" | wc -l | tr -d ' ') screens"
      else
        status=1
        echo "::error::$variant: a screen could not be captured"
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
