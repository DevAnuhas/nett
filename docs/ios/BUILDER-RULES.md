# Rules for anyone building the Nett iPhone app

Read with `docs/ios/ARCHITECTURE.md` (the contract) and `AGENTS.md` (repo rules). These rules come
from the owner; they are not suggestions.

## 1. Hard limits

- **Nothing is signed.** Every build uses `CODE_SIGNING_ALLOWED=NO`. No provisioning profiles,
  certificates, Apple ID, App Store Connect, TestFlight, `-allowProvisioningUpdates`.
- **No simulators or runtimes** are downloaded; no Xcode components installed; Xcode's GUI is not
  used. Everything runs from the command line.
- **No dependencies:** no Swift packages, no Homebrew installs. Apple frameworks only.
- **No deploys, pushes, PRs or merges** by builders. Commit on your branch; the orchestrator
  integrates.
- **Commits:** one per completed task, no AI attribution or Co-Authored-By lines. The repo is
  squash-merge only. Subjects (the repo's history rules):
  1. `type(scope): imperative description`, **at most 72 characters** in total, starting with a
     lowercase verb ("add", "fix", "match", "keep"); detail goes in the body.
  2. Types: `feat`, `fix`, `perf`, `refactor`, `test`, `docs`, `build`, `ci`, `chore`, `revert` (no
     `style`: formatting is `chore`).
  3. Scopes: `ios` (apps/ios outside NettKit, docs/ios), `nettkit`, `app-api`, `aasa`; `db` only for
     shared migrations.
  4. Merges never keep git's default message: `git merge --no-ff -m "feat(ios): merge native/ios-x
     into native/ios"`, or `chore(ios): merge native/ios into native/ios-x` for a sync.
- **History freeze:** if the orchestrator relays a push/merge freeze for the history rewrite, commit
  your work at once (a checkpoint commit is fine), report your branch and HEAD SHA, and do not
  commit again until told; afterwards you continue on the rewritten branch the orchestrator gives
  you. Never rewrite history yourself, never reset a dirty checkout.
- **Data:** synthetic only (merchants, names, numbers in the style of `docs/bank-formats.md`); OTPs
  only as `000000`. Never log tokens, sessions, emails or SMS text.

## 2. Disk (the build Mac has ~16 GB free)

- Build the app **only** with `apps/ios/scripts/build-unsigned.sh`. It refuses under 15 GB free,
  serialises `xcodebuild` across worktrees with a lock, keeps DerivedData in `apps/ios/build/` and
  deletes it afterwards. Expect to wait for the lock; don't work around it.
- `swift test` in `apps/ios/NettKit` is cheap and needs no lock. Delete `apps/ios/NettKit/.build`
  when you finish.
- If the script reports less than 15 GB free, stop and report. Never delete anything outside your
  own worktree.

## 3. Code

- Swift 6 language mode, strict concurrency, **zero warnings** (they are errors in NettKit and the
  app targets).
- Logic lives in NettKit (`swift test` on macOS); views stay thin. Each feature's view model is an
  `@Observable @MainActor final class` in `NettKit/Sources/NettKit/Features/<Feature>/`, built on the
  `NettAPI` protocol (so `MockNettAPI` drives tests and previews), with tests in
  `Tests/NettKitTests/Features/<Feature>/`. Test hygiene as in `AGENTS.md`: no shared mutable state,
  any order, injected clocks, no sleeps.
- Money: only `Money` (integer minor units) and `MoneyFormatter`; keypad input through
  `AmountInput`. Never `Double`/`Decimal` for amounts. Every amount on screen through one
  `MoneyText` component (`.monospacedDigit()`, VoiceOver reads it in words).
- Colours: only `Palette` (`apps/ios/Shared/Palette.swift`) and system semantic colours. No colour
  literals in views.
- Previews: every screen gets `#Preview`s over `MockNettAPI` (light, dark, large Dynamic Type), even
  though they cannot be rendered tonight; they must compile.

## 4. Design (owner's decisions and rules)

- **Native first:** `NavigationStack`, `List`, `Form`, `Picker`, `Menu`, `.nettSheet` (full height),
  `.confirmationDialog`, `.swipeActions`, `.contextMenu`, `.searchable`, `ShareLink`,
  `PhotosPicker`, `.refreshable`, SF Symbols, system fonts (Dynamic Type styles only, no fixed
  sizes). Liquid Glass comes from the system components; don't fake it.
- **Palette:** "Deep forest" in dark (Page `#070C0A`, Card `#0E1512`, Raised `#141D19`, Border
  `#1E2923`, TextPrimary `#E8EFEA`, TextMuted `#A9B6AE`, Accent mint `#86E3A8`, OnAccent
  `#06130C`), system colours in light. Use `Palette.page` etc. for backgrounds the system does not
  already give you; build every list and form as `PaletteList` / `PaletteForm`
  (`Nett/Components/PaletteList.swift`): they put the palette's page behind and its card under
  every row, so no screen shows the system's grey rows or black page (owner, 9 Dec; a bare `List`
  or `Form` fails `PaletteListScanTests`). A row that wants no card says
  `.listRowBackground(Color.clear)`.
- **Navigation (decided; UI3, 4 Dec):** one pill with the four tabs Home · Timeline · Questions ·
  More (Import, Spending, People, Plan, Rules, Settings), and a separate circular + beside it that
  opens the Add sheet and is never a tab (`MainTabBar`, `Router.Tab` has exactly four cases). The
  web keeps its centre + (`apps/web/src/lib/nav.ts`).
- **Trust rules (the owner's words):**
  1. The label says the outcome ("File 12 as Groceries", "Record Rs 4,500.00 counted").
  2. Anything that writes shows a preview or offers **Undo for at least 8 s** (`UndoSnackbar`).
  3. Anything irreversible needs a confirmation sheet stating the consequence, with
     `role: .destructive`.
  4. **One primary button per screen**, always `PrimaryButton` / `.nettPrimary` (NettKit's
     `PrimaryButtonStyle`: accent fill, label, icon and spinner in `onAccent`); everything else
     secondary. Never `.borderedProminent`, `.glassProminent` or a `.confirmationAction` toolbar
     item: iOS draws their labels white, 1.5:1 on mint (a source-scan test fails on them).
  5. Pressed, loading and done states on every button that does work, through `WorkingLabel` and
     `.buttonWork(_:)` (disables while working; the spinner takes the icon's slot, or the title is
     hidden in place, so the button never changes size). Never a hand-rolled `ProgressView` in a
     button label. A success state or haptic after.
  6. Nothing fires on load or on one ambiguous tap.
  7. Links and row actions look tappable (chevron, accent tint, button styles), never plain muted
     text.
- **Red actions (owner rule, 4 Dec):** a destructive action's title, icon and spinner are one
  red: put `.actionTone(.destructive)` on every destructive button outside swipe actions, context
  menus, dialogs, alerts and menus (`ButtonSourceScanTests` fails otherwise). Never a mint icon
  beside red text; standard actions keep the accent.
- **Sheets at full height (owner rule UI6, 4 Dec):** every sheet the app owns opens at the full
  available height, every time, reopened and nested: present it with `.nettSheet(isPresented:)` /
  `.nettSheet(item:)` (NettKit `SheetPolicy`, the large detent only). Never `.sheet`, never
  `presentationDetents` or a detent selection of your own, never `fullScreenCover` for a sheet
  (`SheetPolicyTests` fails on each). Content taller than the sheet scrolls; a fixed primary button
  goes in `.safeAreaInset(edge: .bottom)` on the scrolling content. System alerts, dialogs, menus
  and pickers keep the system's presentation.
- **Editable rows (owner rule, 4 Dec):** an editable form row has a visible label on the left and
  the field trailing, like its label/value neighbours (`LabeledFieldRow`); a placeholder alone is
  not a label.
- **Haptics:** `.sensoryFeedback(.success, trigger:)` when a write succeeds; `.warning` when an
  import is held.
- **Accessibility:** every custom row has a VoiceOver label and value; swipe actions are mirrored by
  `accessibilityAction`s; Reduce Motion respected; tap targets ≥ 44 pt; works at the largest
  accessibility text size (rows wrap, nothing truncates amounts).
- **Wording:** plain words, the web's wording where the web already says it (read the web
  component for the same screen). Where you invent wording or make any other product or design
  choice, add a row to "Proposed in the build" in `docs/ios/DECISIONS-FOR-OWNER.md` (where, what
  you chose, the alternative). The owner reviews them.
- **Actions audit:** every button or gesture that writes gets a row in `docs/ios/ACTIONS.md`
  (screen, label, API call, preview/Undo, confirmation). Append your rows; don't reorder others'.

## 5. Ownership and merging

- Edit only the paths your brief lists. Shared files you may need (e.g. a `Components/` view another
  builder owns): don't edit them; write what you need in your report, or add a small private view
  in your own feature folder.
- `Nett.xcodeproj` uses synchronized folders: new files under `apps/ios/Nett/`, `Shared/`,
  `NettWidgets/`, `NettShare/` are picked up without editing the project. Don't edit the project
  file unless your brief says so.
- Your final report: branch + HEAD SHA, commits, what is built, `swift test` count, build result
  and warnings, what could not be verified without a device, proposed decisions you added, and
  anything in the contract that was wrong.
