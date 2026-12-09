#!/usr/bin/env python3
"""Creates and boots the simulators the UI job runs on, on the newest iOS runtime of the image.

`regular` is a 390 pt wide phone, `small` the narrowest phone the runtime supports. Each falls back
along its list, and a fallback is reported, never silent. The status bar is fixed (9:41, full
signal and battery) so screenshots compare across runs. Prints `regular=<udid>` and
`small=<udid>` for $GITHUB_OUTPUT on stdout, and what it chose on stderr.

    python3 scripts/ci/ios-simulators.py >> "$GITHUB_OUTPUT"
"""
import json
import subprocess
import sys

WANTED = {
    # 390 pt: iPhone 16e (and 12/13/14, 390 x 844), then the nearest sizes.
    "regular": ["iPhone 16e", "iPhone 14", "iPhone 13", "iPhone 16", "iPhone 17"],
    # The narrowest: 375 pt (SE, 13 mini, 12 mini), then whatever is narrowest after those.
    # The last resort is a 390 pt phone, reported as a notice, never silent.
    "small": ["iPhone SE (3rd generation)", "iPhone 13 mini", "iPhone 12 mini", "iPhone SE (2nd generation)", "iPhone 16e", "iPhone 14", "iPhone 13"],
}


def simctl(*args):
    return subprocess.run(["xcrun", "simctl", *args], check=True, capture_output=True, text=True).stdout


def version(runtime):
    return tuple(int(part) for part in runtime["version"].split("."))


def iphones(runtime):
    return {d["name"]: d for d in runtime.get("supportedDeviceTypes", []) if d.get("productFamily") == "iPhone"}


def main():
    runtimes = sorted(
        (r for r in json.loads(simctl("list", "runtimes", "-j"))["runtimes"]
         if r.get("platform") == "iOS" and r.get("isAvailable")),
        key=version, reverse=True)
    if not runtimes:
        sys.exit("::error::No available iOS simulator runtime on this image")
    for runtime in runtimes:
        print(f"Runtime {runtime['name']} ({runtime['identifier']}): {sorted(iphones(runtime))}", file=sys.stderr)
    chosen = {}
    for role, names in WANTED.items():
        # The newest runtime that has one of the wanted phones: an image can carry device-specific
        # runtimes (iOS 27.2 for one new model only), and a phone the person doesn't have is not
        # evidence (9 Dec 2026: the first run landed on such a device).
        pick = next(((r, n) for r in runtimes for n in names if n in iphones(r)), None)
        if pick is None:
            sys.exit(f"::error::No runtime on this image has a {role} phone from {names}")
        runtime, name = pick
        if name != names[0]:
            print(f"::notice::{role}: {names[0]} is not available; using {name}", file=sys.stderr)
        udid = simctl("create", f"Nett {role}", iphones(runtime)[name]["identifier"], runtime["identifier"]).strip()
        simctl("boot", udid)
        simctl("bootstatus", udid, "-b")
        simctl(
            "status_bar", udid, "override", "--time", "9:41", "--dataNetwork", "wifi", "--wifiMode", "active",
            "--wifiBars", "3", "--cellularMode", "active", "--cellularBars", "4", "--batteryState", "charged",
            "--batteryLevel", "100",
        )
        chosen[role] = udid
        print(f"{role}: {name} on {runtime['name']} {udid}", file=sys.stderr)
    for role, udid in chosen.items():
        print(f"{role}={udid}")


if __name__ == "__main__":
    main()
