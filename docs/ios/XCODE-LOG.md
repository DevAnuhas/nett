# What was done with Xcode tonight (plain words)

You asked for a log of anything done in Xcode, because you have not used it before. Short
version: **Xcode's window was never opened.** Everything ran from the command line, nothing was
signed, nothing was downloaded, and no simulator was installed. Xcode was only used as a compiler.

## The project file

`apps/ios/Nett.xcodeproj` was written by hand (no generator tool). It describes three products:

- **Nett**: the app.
- **NettWidgets**: the Safe to spend widget, for the Home Screen and Lock Screen.
- **NettShare**: the "Share → nett" extension, for importing a statement from Mail or Files.

All three use **NettKit**, a library of all the logic (money, the API, sign-in, the text filter),
kept in `apps/ios/NettKit` so it can be tested on the Mac without a phone or simulator.

The project uses "synchronized folders": any Swift file put in `apps/ios/Nett/` (or the widget and
share folders) becomes part of the app automatically. Nobody needs to edit the project file to add
a screen. Every setting (bundle ID, team, App Group…) lives in text files in `apps/ios/Config/`,
mainly `Identity.xcconfig`, so you can change a name in one place.

## Commands that were run, and why

| Command                                                                                   | What it did                                                                                                                                           |
| ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `xcodebuild -version`, `xcodebuild -showsdks`                                             | Checked which Xcode (27.2) and iPhone SDK (iOS 27.2) are installed. Nothing downloaded.                                                               |
| `xcodebuild -list`                                                                        | Asked Xcode to read the hand-written project: it is valid and lists the three products.                                                               |
| `apps/ios/scripts/build-unsigned.sh` (wraps `xcodebuild … build CODE_SIGNING_ALLOWED=NO`) | Compiled the app and both extensions for "any iPhone", **without signing**. Run many times tonight; every final run: **BUILD SUCCEEDED, 0 warnings**. |
| `swift test` (in `apps/ios/NettKit`)                                                      | Built and ran NettKit's tests on the Mac. No simulator needed.                                                                                        |
| `swift apps/ios/scripts/make-icons.swift`                                                 | Drew the app icon images (default, dark, tinted) from `brand/` with Apple's drawing library.                                                          |
| `xcrun assetutil --info`                                                                  | Listed what went into the compiled image catalog (icon, colours, bank logos).                                                                         |
| `plutil -lint`, `plutil -p`                                                               | Checked the settings files (Info.plists, entitlements) are valid and printed the built app's settings.                                                |
| `sips`                                                                                    | Read the icon images' size and transparency.                                                                                                          |

## Safety rails

- **No signing:** every build passes `CODE_SIGNING_ALLOWED=NO`. No certificates or profiles were
  created; your Apple account was never used.
- **Disk:** the Mac had about 15–21 GB free all night. The build script refuses to start under
  15 GB, lets only one build run at a time, keeps its temporary files inside the repo
  (`apps/ios/build/`) and deletes them when it finishes (each build used about 250–350 MB while
  running).
- **No simulator:** none was downloaded. Previews (the live canvas in Xcode) need one; SETUP.md
  Part 8 says how to get it later, when there is room.

## What you will do in Xcode tomorrow

See `docs/ios/SETUP.md`: sign in to the Arno & Co. team, let Xcode set up signing, plug in your
iPhone, press ▶. That is the first time the app will be signed, and the first time it runs.
