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
    "small": ["iPhone SE (3rd generation)", "iPhone 13 mini", "iPhone 12 mini", "iPhone SE (2nd generation)"],
}


def simctl(*args):
    return subprocess.run(["xcrun", "simctl", *args], check=True, capture_output=True, text=True).stdout


def version(runtime):
    return tuple(int(part) for part in runtime["version"].split("."))


def main():
    runtimes = [
        r for r in json.loads(simctl("list", "runtimes", "-j"))["runtimes"]
        if r.get("platform") == "iOS" and r.get("isAvailable")
    ]
    if not runtimes:
        sys.exit("::error::No available iOS simulator runtime on this image")
    runtime = max(runtimes, key=version)
    supported = [d for d in runtime.get("supportedDeviceTypes", []) if d.get("productFamily") == "iPhone"]
    by_name = {d["name"]: d for d in supported}
    print(f"Runtime {runtime['name']} ({runtime['identifier']})", file=sys.stderr)
    chosen = {}
    for role, names in WANTED.items():
        name = next((n for n in names if n in by_name), None)
        if name is None:
            name = supported[0]["name"] if role == "small" else supported[-1]["name"]
            print(f"::warning::No {role} phone from {names}; using {name}", file=sys.stderr)
        elif name != names[0]:
            print(f"::notice::{role}: {names[0]} is not on this runtime; using {name}", file=sys.stderr)
        udid = simctl("create", f"Nett {role}", by_name[name]["identifier"], runtime["identifier"]).strip()
        simctl("boot", udid)
        simctl("bootstatus", udid, "-b")
        simctl(
            "status_bar", udid, "override", "--time", "9:41", "--dataNetwork", "wifi", "--wifiMode", "active",
            "--wifiBars", "3", "--cellularMode", "active", "--cellularBars", "4", "--batteryState", "charged",
            "--batteryLevel", "100",
        )
        chosen[role] = udid
        print(f"{role}: {name} {udid}", file=sys.stderr)
    for role, udid in chosen.items():
        print(f"{role}={udid}")


if __name__ == "__main__":
    main()
