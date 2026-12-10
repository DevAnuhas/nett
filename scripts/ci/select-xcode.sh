#!/bin/sh
# Selects the Xcode the iPhone app is built with, or fails naming what the runner image has.
#   sh scripts/ci/select-xcode.sh 27.2
set -eu
xc="/Applications/Xcode_$1.app"
if [ ! -d "$xc" ]; then
  echo "::error::No Xcode $1 on this runner image. Available:"
  ls -d /Applications/Xcode*.app
  exit 1
fi
sudo xcode-select -s "$xc"
xcodebuild -version
xcodebuild -showsdks | grep -i -E 'iphoneos|iphonesimulator'
