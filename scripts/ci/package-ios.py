"""Record and package the unsigned generic-device build for local signing."""

import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import subprocess
import sys
import tarfile

BUNDLES = {
    ".": "com.arnoandco.nett",
    "PlugIns/NettShare.appex": "com.arnoandco.nett.share",
    "PlugIns/NettWidgets.appex": "com.arnoandco.nett.widgets",
}
PRIVATE_NAMES = {"_codesignature", "coderesources", "secrets.xcconfig", ".env"}
PRIVATE_SUFFIXES = {".cer", ".crt", ".key", ".log", ".mobileprovision", ".provisionprofile", ".p12", ".p8", ".pem"}


def output(*command):
    return subprocess.check_output(command, text=True).strip()


def bundle_metadata(app):
    bundles = {}
    for relative, identifier in BUNDLES.items():
        bundle = app / relative
        info = plistlib.loads((bundle / "Info.plist").read_bytes())
        binary = bundle / info["CFBundleExecutable"]
        if (
            info["CFBundleIdentifier"] != identifier
            or info["CFBundleSupportedPlatforms"] != ["iPhoneOS"]
            or output("xcrun", "lipo", "-archs", str(binary)) != "arm64"
            or not re.fullmatch(r"sb_publishable_[A-Za-z0-9_-]+", info["NettSupabasePublishableKey"])
            or subprocess.run(["codesign", "--display", str(bundle)], capture_output=True).returncode == 0
        ):
            raise ValueError(f"Unexpected platform, configuration, or signature in {relative}")
        bundles[relative] = {
            "identifier": identifier,
            "version": info["CFBundleShortVersionString"],
            "build": info["CFBundleVersion"],
            "executable": info["CFBundleExecutable"],
        }
    return bundles


def package(app, dest):
    if app.name != "Nett.app" or app.is_symlink():
        raise ValueError("Expected the generic device Nett.app")
    root = app.resolve(strict=True)
    entries = sorted(app.rglob("*"))
    for path in entries:
        name = path.name.lower()
        if name in PRIVATE_NAMES or path.suffix.lower() in PRIVATE_SUFFIXES:
            raise ValueError(f"Private or signing material in {path.relative_to(app)}")
        if path.is_symlink():
            if not path.resolve(strict=True).is_relative_to(root) or os.path.isabs(os.readlink(path)):
                raise ValueError(f"Nonportable link in {path.relative_to(app)}")
        elif not (path.is_file() or path.is_dir()):
            raise ValueError(f"Unsupported file type in {path.relative_to(app)}")
        elif path.suffix.lower() in {".dylib", ".framework"}:
            if subprocess.run(["codesign", "--display", str(path)], capture_output=True).returncode == 0:
                raise ValueError(f"Signed embedded code in {path.relative_to(app)}")
    bundles = bundle_metadata(app)
    dest.mkdir()
    archive = dest / "Nett.app.tar.gz"
    with tarfile.open(archive, "w:gz") as tar:
        tar.add(app, arcname=app.name)
    with archive.open("rb") as handle:
        digest = hashlib.file_digest(handle, "sha256").hexdigest()

    manifest = {
        "commit": output("git", "rev-parse", "HEAD"),
        "tree": output("git", "rev-parse", "HEAD^{tree}"),
        "ios_tree": output("git", "rev-parse", "HEAD:apps/ios"),
        "repository": os.environ["GITHUB_REPOSITORY"],
        "workflow_ref": os.environ["GITHUB_WORKFLOW_REF"],
        "workflow_sha": os.environ["GITHUB_WORKFLOW_SHA"],
        "event": os.environ["GITHUB_EVENT_NAME"],
        "run_id": int(os.environ["GITHUB_RUN_ID"]),
        "run_attempt": int(os.environ["GITHUB_RUN_ATTEMPT"]),
        "runner_environment": os.environ["RUNNER_ENVIRONMENT"],
        "runner_os": os.environ["RUNNER_OS"],
        "runner_arch": os.environ["RUNNER_ARCH"],
        "runner_image": os.environ.get("ImageOS"),
        "runner_image_version": os.environ.get("ImageVersion"),
        "xcode": output("xcodebuild", "-version").splitlines(),
        "sdk": output("xcrun", "--sdk", "iphoneos", "--show-sdk-version"),
        "configuration": "Debug",
        "architecture": "arm64",
        "bundles": bundles,
        "archive": archive.name,
        "sha256": digest,
    }
    (dest / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")


if __name__ == "__main__":
    package(Path(sys.argv[1]), Path(sys.argv[2]))
