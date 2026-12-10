#!/usr/bin/env python3
"""Creates and boots the simulator one UI job runs on, on the newest iOS runtime of the image.

The UI job runs once per phone, each on its own runner: `regular` is a 390 pt wide phone, `small`
the narrowest phone the runtime supports. Each falls back along its list, and a fallback is
reported, never silent. The status bar is fixed (9:41, full signal and battery, no carrier name) so
screenshots compare across runs; what a phone refuses of that stays its own, reported as a notice,
and the job goes on. Prints `udid=<udid>` for $GITHUB_OUTPUT on stdout, and what it chose on stderr.

    python3 scripts/ci/ios-simulators.py regular >> "$GITHUB_OUTPUT"
"""
import json
import os
import subprocess
import sys

WANTED = {
    # 390 pt: iPhone 16e (and 12/13/14, 390 x 844), then the nearest sizes.
    "regular": ["iPhone 16e", "iPhone 14", "iPhone 13", "iPhone 16", "iPhone 17"],
    # The narrowest: 375 pt (SE, 13 mini, 12 mini), then whatever is narrowest after those.
    # The last resort is a 390 pt phone, reported as a notice, never silent.
    "small": ["iPhone SE (3rd generation)", "iPhone 13 mini", "iPhone 12 mini", "iPhone SE (2nd generation)", "iPhone 16e", "iPhone 14", "iPhone 13"],
}


# The status bar every screenshot shows: 9:41, full Wi-Fi and signal, a full battery, no carrier
# name. One flag and its value per entry, applied together when the phone takes them all.
STATUS_BAR = [
    ("--time", "9:41"),
    ("--dataNetwork", "wifi"),
    ("--wifiMode", "active"),
    ("--wifiBars", "3"),
    ("--cellularMode", "active"),
    ("--cellularBars", "4"),
    ("--operatorName", ""),
    ("--batteryState", "charged"),
    ("--batteryLevel", "100"),
]


# How long one simctl call may take (seconds): booting a new phone takes minutes on a hosted
# runner, everything else seconds. A call past its limit fails the step with what it was doing,
# instead of holding the job until its own time limit (a hung simulator, 9 Dec 2026). Tests set
# them lower through the environment.
CALL_SECONDS = int(os.environ.get("NETT_SIM_CALL_SECONDS", "120"))
BOOT_SECONDS = int(os.environ.get("NETT_SIM_BOOT_SECONDS", "900"))


def simctl(*args, seconds=CALL_SECONDS):
    try:
        return subprocess.run(
            ["xcrun", "simctl", *args], check=True, capture_output=True, text=True, timeout=seconds
        ).stdout
    except subprocess.TimeoutExpired:
        sys.exit(f"::error::simctl {' '.join(args[:2])} gave no answer in {seconds}s")


def try_simctl(*args):
    """Runs simctl and returns its error in words, or None when it worked. Never raises."""
    try:
        result = subprocess.run(["xcrun", "simctl", *args], capture_output=True, text=True, timeout=CALL_SECONDS)
    except subprocess.TimeoutExpired:
        return f"no answer in {CALL_SECONDS}s"
    except OSError as error:
        return str(error)
    if result.returncode == 0:
        return None
    lines = (result.stderr or result.stdout).strip().splitlines()
    return lines[-1] if lines else f"exit {result.returncode}"


def override_status_bar(role, udid):
    """Fixes the status bar so screenshots compare across runs. All flags at once first; when the
    phone refuses that (the SE took some and refused others, 9 Dec 2026), one flag at a time, so a
    flag it doesn't support never drops the rest. Whatever stays the phone's own is a notice, never
    a failed job: the screenshots are still evidence."""
    together = [part for pair in STATUS_BAR for part in pair]
    if try_simctl("status_bar", udid, "override", *together) is None:
        return
    kept = []
    for flag, value in STATUS_BAR:
        error = try_simctl("status_bar", udid, "override", flag, value)
        if error is not None:
            kept.append(f"{flag} ({error})")
    if kept:
        print(f"::notice::{role}: the status bar keeps its own {', '.join(kept)}", file=sys.stderr)


def version(runtime):
    return tuple(int(part) for part in runtime["version"].split("."))


def iphones(runtime):
    return {d["name"]: d for d in runtime.get("supportedDeviceTypes", []) if d.get("productFamily") == "iPhone"}


def main():
    if len(sys.argv) != 2 or sys.argv[1] not in WANTED:
        sys.exit(f"::error::Usage: ios-simulators.py <{'|'.join(WANTED)}>")
    role = sys.argv[1]
    names = WANTED[role]
    runtimes = sorted(
        (r for r in json.loads(simctl("list", "runtimes", "-j"))["runtimes"]
         if r.get("platform") == "iOS" and r.get("isAvailable")),
        key=version, reverse=True)
    if not runtimes:
        sys.exit("::error::No available iOS simulator runtime on this image")
    for runtime in runtimes:
        print(f"Runtime {runtime['name']} ({runtime['identifier']}): {sorted(iphones(runtime))}", file=sys.stderr)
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
    simctl("boot", udid, seconds=BOOT_SECONDS)
    simctl("bootstatus", udid, "-b", seconds=BOOT_SECONDS)
    override_status_bar(role, udid)
    print(f"{role}: {name} on {runtime['name']} {udid}", file=sys.stderr)
    print(f"udid={udid}")


if __name__ == "__main__":
    main()
