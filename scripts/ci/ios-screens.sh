#!/bin/bash
# Runs the UI tests (apps/ios/NettUITests) on each simulator in each appearance and text size, and
# keeps every screenshot they take: <out>/<device>-<appearance>-<text size>/<screen>.png.
# The two phones run side by side; each runs its four variants in turn. A failing run is reported
# with its log tail and fails the script once every variant has run, so one failure never hides
# the screenshots of the others.
#   REGULAR=<udid> SMALL=<udid> bash scripts/ci/ios-screens.sh <out>
set -uo pipefail
out=$1
mkdir -p "$out/results"
# The test run build-for-testing wrote: both phones run from it, so neither touches the build.
testrun=$(ls apps/ios/build/DerivedData/Build/Products/*.xctestrun 2>/dev/null | head -1)
if [ -z "$testrun" ]; then
  echo "::error::No .xctestrun file: did build-for-testing run?"
  exit 1
fi

run_device() {
  local device=$1 udid=$2 status=0
  for appearance in light dark; do
    for size in large accessibility-extra-extra-extra-large; do
      local text=default
      [ "$size" = large ] || text=largest
      local variant="$device-$appearance-$text"
      xcrun simctl ui "$udid" appearance "$appearance"
      xcrun simctl ui "$udid" content_size "$size"
      if TEST_RUNNER_NETT_SCREENSHOT_DIR="$out" TEST_RUNNER_NETT_SCREENSHOT_VARIANT="$variant" \
        xcodebuild test-without-building -xctestrun "$testrun" \
          -destination "platform=iOS Simulator,id=$udid" \
          -only-testing:NettUITests -resultBundlePath "$out/results/$variant.xcresult" >"$out/$variant.log" 2>&1; then
        echo "$variant: passed"
      else
        status=1
        echo "::error::$variant: UI tests failed"
        grep -E "error:|XCTAssert|Test Case .* failed|failed \(" "$out/$variant.log" | tail -40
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
