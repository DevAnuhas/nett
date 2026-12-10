# Nett for iPhone

Native SwiftUI app, a widget extension and a share extension, plus `NettKit` (a Swift package with
everything that is not a view). The contract is [`docs/ios/ARCHITECTURE.md`](../../docs/ios/ARCHITECTURE.md);
read it first.

## Build and test (command line only)

```sh
# NettKit: models, money, API, mock, ... (macOS, no simulator)
cd apps/ios/NettKit && swift test

# The app and both extensions, unsigned, for a generic iPhone (check disk first: df -h /)
xcodebuild -project apps/ios/Nett.xcodeproj -scheme Nett -destination 'generic/platform=iOS' \
  -derivedDataPath apps/ios/build/DerivedData CODE_SIGNING_ALLOWED=NO COMPILER_INDEX_STORE_ENABLE=NO build
```

Both must finish with zero warnings. DerivedData lives only in `apps/ios/build/` (gitignored); delete
`apps/ios/build` and `apps/ios/NettKit/.build` when you are done (this Mac is short on disk).

## Layout

| Path             | What                                                                                                                                  |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `Nett.xcodeproj` | Hand-made project (objectVersion 77), no generator. Targets `Nett`, `NettWidgets`, `NettShare`; shared scheme `Nett` builds all three |
| `Config/`        | xcconfigs, the three `*-Info.plist` files and the three `.entitlements` files                                                         |
| `Nett/`          | App target sources and `Resources/Assets.xcassets` (AppIcon, Institutions logos)                                                      |
| `Shared/`        | Compiled into the app **and** the widget extension; `Palette.xcassets` + `Palette.swift`                                              |
| `NettWidgets/`   | Widget extension sources                                                                                                              |
| `NettShare/`     | Share extension sources (`ShareViewController` is the principal class)                                                                |
| `NettKit/`       | Local Swift package linked into all three targets                                                                                     |
| `scripts/`       | Generators with a `--check` mode (below)                                                                                              |

### Adding files

`Nett/`, `Shared/`, `NettWidgets/` and `NettShare/` are **file-system-synchronized folders**: every
file inside belongs to its target(s) with no project edit. Create `Nett/Features/Home/HomeView.swift`
and the next build compiles it. So:

- Put Swift files in the folder of the target that needs them (`Shared/` for app + widgets).
- Anything that is not source or an asset catalog (a `.json`, a `.md`) is copied into the bundle as
  a resource. Keep notes and fixtures out of these folders.
- Info.plists and entitlements stay in `Config/` (outside the synchronized folders) so they are never
  copied as resources.
- Never edit `project.pbxproj` for a new file. The orchestrator owns it (and `NettKit/Package.swift`).

## NettKit for UI work

- **API:** views talk to `any NettAPI`. `MockNettAPI()` serves three weeks of synthetic data and
  applies writes consistently (answer a group: its questions go and a rule appears; Undo brings them
  back). `MockNettAPI.preview()` adds a short delay; `await api.failNext(with: .offline)` shows error
  states. Errors are `APIError`; show `error.userMessage`.
- **Previews:** `SampleData.home`, `.reviewQueue`, `.timeline`, `.transactionDetails`, `.planScreen`,
  `.people`, `.rules`, `.devices`, `.agents`, `.importStatus`, `.auditLog`, `.institutions`.
- **Money:** `money.formatted` (`Rs 1,250.00`, equal to the web's `formatMoney`), `.formattedWhole`
  (`Rs 1,250`), `.spokenDescription` for VoiceOver (`minus 850 rupees and 50 cents`),
  `MoneyFormatter.format(_:sign:code:)` for `+Rs` / codes. The keypad is `AmountInput` (integer maths;
  `press(_:)` and `paste(_:)` return false when refused, for a haptic).
- **Dates:** API dates stay `String` (`YYYY-MM-DD`); compute with `LocalDate("2026-12-04")`. Instants are
  `Date`. Decode with `JSONDecoder.nett`, encode with `JSONEncoder.nett`.
- **New server values:** string unions decode unknown values as `.unknown(raw)` and tagged unions as
  `.unknown(object)`; always handle the `unknown` case in a `switch`.

## Identifiers and other placeholders: change them in one place

Bundle ids, the display name, the App Group, the Keychain group, the URL scheme, the web host and the
team are **placeholders until the owner decides**. Each is one variable in
[`Config/Identity.xcconfig`](Config/Identity.xcconfig); the bundle ids, the Info.plists and the
entitlements of all three targets read them from there.

| Variable                     | Today                              | Drives                                                         |
| ---------------------------- | ---------------------------------- | -------------------------------------------------------------- |
| `DEVELOPMENT_TEAM`           | `FMS4W53T57`                       | signing team, `NettKeychainGroup` prefix                       |
| `NETT_BUNDLE_ID_PREFIX`      | `com.arnoandco.nett`               | app id; `.widgets` and `.share` for the extensions             |
| `NETT_DISPLAY_NAME`          | `Nett`                             | name under the icon, share sheet, Face ID prompt               |
| `NETT_APP_GROUP`             | `group.$(NETT_BUNDLE_ID_PREFIX)`   | App Group entitlement, `NettAppGroup` Info.plist key           |
| `NETT_KEYCHAIN_GROUP_SUFFIX` | `$(NETT_BUNDLE_ID_PREFIX).shared`  | Keychain access group (after the team prefix)                  |
| `NETT_URL_SCHEME`            | `nett`                             | `CFBundleURLSchemes`, `NettURLScheme`                          |
| `NETT_DOMAIN_HOST`           | `nettledger.com`                   | associated domains (applinks, webcredentials), link hosts      |
| `NETT_VERCEL_HOST`           | `nett-ledger.vercel.app`           | associated domains (applinks, webcredentials), link hosts      |
| `NETT_WEB_HOST`              | `$(NETT_VERCEL_HOST)`              | `NettWebURL` (the web app the app opens) until the cutover     |
| `NETT_SIGN_IN_LINK_HOSTS`    | both hosts above                   | `NettSignInLinkHosts`: where the email's link opens the app    |
| `NETT_SIGN_IN_LINK_PATH`     | `/auth/confirm`                    | `NettSignInLinkPath`                                           |
| `NETT_SIGN_IN_LINK_TYPE`     | `email`                            | `NettSignInLinkType`: the only link type that signs in         |
| `NETT_SIGN_IN_LINK_VIA`      | `app`                              | `NettSignInLinkVia`: only links marked `via=app` are the app's |
| `NETT_SUPABASE_HOST`         | `qvyiwmqswyertmqhqugc.supabase.co` | `NettSupabaseURL`, `NettAppAPIURL`, `NettIngestURL`            |

Changing one is a one-line edit, then a build. Outside this repo, a change also needs:

- **Bundle id, App Group or Keychain group:** the same ids registered in the Apple Developer portal
  (automatic signing does it on the owner's first signed build), and any code constants in NettKit that
  mirror them (the app reads `NettAppGroup` / `NettKeychainGroup` from Info.plist, so prefer that).
- **Bundle id or team:** `apps/web/public/.well-known/apple-app-site-association` (`appIDs`).
- **Web host:** the AASA file on every host (the web thread's). The passkey relying party is the
  server's `rpId`, `nett-ledger.vercel.app` for good: never move it, or existing passkeys stop
  working.
- **URL scheme:** the hosted Supabase project's Redirect URLs (`<scheme>://auth/callback`).

Other placeholders the owner decides: the icon artwork (`scripts/make-icons.swift`), the colour
palette (`Shared/Palette.xcassets`), and which widgets/share flows ship.

### Info.plist keys the code reads

All three targets carry the same `Nett*` keys (values from the xcconfigs): `NettSupabaseURL`,
`NettSupabasePublishableKey`, `NettAppAPIURL`, `NettIngestURL`, `NettWebURL`, `NettSignInLinkHosts`,
`NettSignInLinkPath`, `NettSignInLinkType`, `NettSignInLinkVia`, `NettAppGroup`, `NettKeychainGroup`
(`<team>.<suffix>`), `NettURLScheme`. There is no email sign-in mode key: every build handles both
kinds of sign-in email (docs/ios/ARCHITECTURE.md §3.2).

### The Supabase publishable key

Public by design (the web bundle has it) and committed in `Base.xcconfig` (owner, D13). An
untracked `Config/Secrets.xcconfig` (see `Secrets.example.xcconfig`, included with `#include?`) can
override it to point a build at another Supabase project.

## Colours

The **"Deep forest"** palette is the owner's choice (4 Dec 2026). `Shared/Palette.xcassets` holds
`AccentColor` (the app tint: dark `#86E3A8`, light `#187A42`, the owner's decision C2) and a
`Palette/` folder of roles:

| Role (`Color.palette.…`) | Dark          | Light (live iOS system colour)     |
| ------------------------ | ------------- | ---------------------------------- |
| `page`                   | `#070C0A`     | `systemGroupedBackground`          |
| `card`                   | `#0E1512`     | `secondarySystemGroupedBackground` |
| `raised`                 | `#141D19`     | `tertiarySystemGroupedBackground`  |
| `border`                 | `#1E2923`     | `separator`                        |
| `textPrimary`            | `#E8EFEA`     | `label`                            |
| `textMuted`              | `#A9B6AE`     | `secondaryLabel`                   |
| `accent`                 | `#86E3A8`     | `#187A42` (owner's decision C2)    |
| `onAccent`               | `#06130C`     | white                              |
| `swipeAccent`            | `#187A42`     | `#187A42` (white labels, proposed) |
| `moneyIn`                | system green  | `#187A42` (proposed, AA)           |
| `warning`                | system orange | `#7A5600` (proposed, AA)           |
| `danger`                 | system red    | `#C4221F` (proposed, AA)           |

Code uses `Color.palette.<role>` (`Shared/Palette.swift`): dark values come from the colour sets, light
values are the system colours resolved live (so Increase Contrast works). The sets' light appearances
reference the same system colours, but the asset compiler bakes those to fixed values, so do not use
Xcode's generated `Color.Palette.<role>`. The status roles `moneyIn`, `warning` and `danger` are
defined in code (system colours in dark; darker light values that reach 4.5:1, proposed): never use
the system `.green` / `.orange` / `.red` directly. To change dark mode, edit the colour sets.

A filled accent button is `PrimaryButton` (or `.buttonStyle(.nettPrimary)`): NettKit's
`PrimaryButtonStyle` with `accent` and `onAccent`, so its label, icon and spinner read on the fill in
both modes. Show loading and done with `WorkingLabel` and `.buttonWork(_:)`: the spinner takes the
icon's place (or covers the hidden title), so the button never changes size. `ButtonSourceScanTests`
rejects `.borderedProminent`, `.confirmationAction`, white, accent swipe actions and spinners
hand-rolled into buttons.

## Scripts

| Command                                                  | Does                                                                                                                                                                                                                                |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `swift apps/ios/scripts/make-icons.swift [--check]`      | Renders `AppIcon` (any, dark, tinted; 1024 single size) from the brand mark geometry                                                                                                                                                |
| `bun apps/ios/scripts/copy-logos.ts [--check]`           | Copies `apps/web/public/institutions/*` into `Institutions/<code>` image sets, named by the code in `packages/core/src/institutions.ts`                                                                                             |
| `bun apps/ios/scripts/export-money-vectors.ts [--check]` | Writes `NettKit/Tests/NettKitTests/Fixtures/money/vectors.json` from core's real `formatMoney` / `formatMoneyWhole`; the Swift `MoneyFormatter` must match every vector                                                             |
| `bun apps/ios/scripts/export-institutions.ts [--check]`  | Writes `NettKit/Tests/NettKitTests/Fixtures/models/institutions.json` from core's `INSTITUTIONS` (no support level: retired 9 Dec 2026, every bank gets the same features); a Swift test proves `SampleData.institutions` equals it |

`--check` exits non-zero on drift (CI). After a write, run `bunx oxfmt apps/ios` (the repo formatter
owns JSON layout; the checks compare JSON by value, not by text).
