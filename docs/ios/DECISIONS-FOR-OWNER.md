# nett for iPhone: decisions for the owner

These are product and design choices that are yours to make. Each one has the options, what each
costs, my recommendation, and what is in the code today until you answer. Nothing here is built
beyond a placeholder. Answer inline (write your choice under **Your call**) or in the thread.

What is already being built regardless (foundations): the Swift package NettKit (models, money
formatting proven equal to the web's, the API client, sign-in plumbing, Keychain storage, the
on-device SMS filter, the "Save to nett" intent), the app API on the server, and their tests. A
minimal app shell lets you run it: sign in, connect this iPhone for texts, "Test it", sign out.

---

## A. Identity

### A1. App name on the Home Screen

- **a) `nett`** (lower case, like the web wordmark).
- **b) `Nett`.**
- **c) Something longer for the App Store** ("nett: money to the cent"), with `nett` under the icon.

Recommendation: **a** under the icon, and decide the App Store name only when you go beyond
TestFlight. Today: `nett` (one xcconfig line).

**Your call:**

### A2. Bundle ID (permanent once uploaded to App Store Connect)

- **a) `com.arnoandco.nett`** (+ `.widgets`, `.share`; App Group `group.com.arnoandco.nett`).
- **b) `co.arno.nett`** (if Arno & Co. owns `arno.co`).
- **c) A product domain you own, reversed** (e.g. `app.nett.ios`) if nett may move to its own company.

Recommendation: **c** if nett might ever leave Arno & Co., otherwise **a**. A bundle ID cannot be
moved between teams without an App Store transfer, and cannot be renamed. Today: **a**, set in one
place (`apps/ios/Config/Base.xcconfig`, `NETT_BUNDLE_ID_PREFIX`).

**Your call:**

### A3. Icon variants (iOS 26+: default, dark, tinted, clear)

- **a) Derived automatically** from `brand/nett-icon.svg`: dark = the mark on transparent, tinted =
  grayscale. Done today as a placeholder.
- **b) A layered Liquid Glass icon made in Icon Composer** (Apple's free tool, comes with Xcode): the
  mark as a foreground layer over a background layer, so iOS renders glass, dark, tinted and clear
  versions properly.
- **c) Hand-designed PNGs** for each appearance.

Recommendation: **b**. It is the iOS 26+ way and looks first-party; about an hour in Icon Composer
with the existing SVG. Today: **a**.

**Your call:**

### A4. Minimum iOS version

- **a) iOS 26** (iPhone 11 and later): Liquid Glass, current SwiftUI.
- **b) iOS 27 only**: the newest APIs without `if #available` checks, but older phones cannot install.

Recommendation: **a**. Your iPhone 14 Pro runs iOS 27 either way; iOS 27-only touches are guarded.
Today: **a**.

**Your call:**

## B. Structure

### B1. Tabs

- **a) Five tabs:** Home · Questions · Timeline · Accounts · Settings, with Add as a `+` in the
  toolbar. Mirrors the web, every daily job one tap away.
- **b) Four tabs + a centre Add tab:** Home · Questions · Add · Timeline · Settings (Accounts inside
  Home). Fast entry, but a centre "action tab" is not a first-party iOS pattern.
- **c) Three tabs:** Today (Home + Questions) · Activity (Timeline + Accounts) · You (Settings, Plan,
  People, Rules). Calm and very iOS 27, more taps to reach accounts.
- **d) iOS 26 tab bar with a Search tab:** a: but Timeline's search becomes the system Search tab
  (`Tab(role: .search)`) that floats apart on the right.

Recommendation: **d** (a with the system search tab): it is what Apple's own apps do on iOS 26/27,
and searching transactions is the most common Timeline job. Questions shows a badge (groups +
singles, counted like the web).

**Your call:**

### B2. Where Add lives

- **a) `+` in the navigation bar** of Home, Timeline and Accounts, opening a sheet: Spend, Money in,
  Cash count, Receipt photo, Import statement.
- **b) A floating button** (Material-style; not first-party on iOS).
- **c) Long-press the app icon / Home Screen quick actions** in addition to a.

Recommendation: **a + c** (quick actions "Add a spend", "Count cash" cost little).

**Your call:**

### B3. What ships in the first TestFlight build

- **a) Capture-first:** sign in, text capture (Save to nett + automation guide + Test it), Home
  (Safe to spend, accounts, the top question), Questions. The daily loop, smallest surface.
- **b) a + Timeline and the detail sheet** (with the SMS / statement evidence).
- **c) Everything** in the web's phone scope: also Accounts, Add (cash, receipt, statement import),
  People, Plan, Rules.

Recommendation: **b** first (a few days of build and review), then Accounts + Add, then
People / Plan / Rules. Every screen reads the same API, so each later step is UI only.

**Your call:**

## C. Look and feel

### C1. Dark mode palette (placeholder today)

You asked for a darker background than the web (`#070b09`), harmonised with the mint.

- **a) Near-black green-neutral:** background `#040705`, surfaces `#0A100C` / `#111915`, hairline
  separators. Close to the web, darker.
- **b) Pure black `#000000`** with system grouped greys: maximum OLED contrast, the most "Apple"
  dark, no brand tint.
- **c) System dark defaults** (black base, system elevated greys), mint only as the tint.

Recommendation: **a** if nett should feel like the same product as the web; **c** if the iPhone app
should feel fully first-party. Whatever you pick is one asset-catalog change (`Palette/*` colour
sets, read through `Shared/Palette.swift`). Today: placeholder values close to **a**.

**Your call:**

### C2. Light mode

- **a) System defaults** (white / system grouped greys), mint darkened for contrast (`#1F8A4C`).
- **b) A warm off-white** like the web's light theme.

Recommendation: **a**.

**Your call:**

### C3. Money colours

- **a) Money out in the normal text colour with a minus sign, money in green with a plus**
  (Apple Wallet style; no red, which reads as an error).
- **b) Out in red, in in green** (bank-app style).
- **c) No colour; signs only.**

Recommendation: **a**. Amounts always use monospaced digits and are spoken in words by VoiceOver.

**Your call:**

### C4. Haptics and motion

- **a) Success haptic when a question is filed, a cash count is recorded, an import reconciles;
  warning haptic when an import is held.** Motion only where it explains a change (a filed group
  leaves the stack), respecting Reduce Motion.
- **b) No haptics.**

Recommendation: **a**.

**Your call:**

## D. Features

### D1. Widgets

- **a) Safe to spend** on the Home Screen (small, medium) and Lock Screen (inline, rectangular),
  plus a **Count cash** button that opens the app on the cash count.
- **b) a without the Lock Screen** (amounts never on a locked phone).
- **c) No widgets in v1.**

Recommendation: **a**, with the Lock Screen amount hidden while the phone is locked
(`privacySensitive`, shown after Face ID unlock). The widget never calls the network; it shows what
the app last saw, with "Updated 10 min ago". The widget target exists today as an empty skeleton.

**Your call:**

### D2. Face ID / Touch ID lock

- **a) Optional, off by default**, toggle in Settings; asks again after 1 minute in the background;
  hides content in the app switcher while on.
- **b) On by default.**
- **c) None** (the phone's own lock is enough).

Recommendation: **a**, with the delay choosable (immediately, 1 min, 15 min).

**Your call:**

### D3. Notifications

Push on an iPhone app needs an APNs key from your developer account and one small change in the
server's notification dispatcher (prepared, off; see `docs/ios/PUSH.md`).

- **a) Push in v1:** new questions over your threshold (urgent kinds always), payday savings
  proposal, the evening digest. Permission asked only from Settings or after your first question,
  never at launch.
- **b) In-app only in v1** (badge on Questions), push later.

Recommendation: **b** for the first TestFlight, **a** right after (it needs the APNs key and the
dispatcher PR approved).

**Your call:**

### D4. Default urgent-notification threshold

Today the profile has `push_threshold_major` (the web's setting). Options: keep the web's value,
or Rs 5,000, Rs 10,000, Rs 25,000.

Recommendation: keep one setting for web and iPhone (the server owns it).

**Your call:**

### D5. Statement import on the phone

- **a) Share sheet extension:** in Mail or Files, Share → nett → "Import statement" → "Reconciled to
  the cent" or "Held" right there.
- **b) "Open in nett"** from Files/Mail (the app opens on the result).
- **c) In-app file picker only** (Add → Import statement).

Recommendation: **a + c** (b comes almost free with them). The share extension target exists today
as an empty skeleton.

**Your call:**

### D6. Text capture on the iPhone app

The app adds a native **Save to nett** action (an App Intent). On iOS 27 an automation is a shortcut
whose first step is a trigger, so the setup becomes: one shortcut "When I receive a message → Save
to nett".

- **a) The native action replaces the signed nett-v3 Shortcut for app users**, with an in-app guide
  (Shortcuts → Library → nett → Edit → › on the first line → Automation on, Confirm Before Run off)
  and a prebuilt automation shortcut you sign once. The web keeps the v3 Shortcut for people without
  the app.
- **b) Keep only the v3 Shortcut** (the app just links to it).

Recommendation: **a**. The intent filters OTPs and non-bank texts on the phone with the very
patterns the v3 Shortcut uses (a test keeps them in sync), creates the device token itself (no
pasting), and "Test it" goes through the same no-store test path.

**Your call:**

### D7. Sign-in on the phone

Passkeys you made on the web in Safari already work in the app (same domain, iCloud Keychain).

- **a) Passkey first, email link as the fallback.** Today the email link must go through Safari
  once ("Open in nett?") because the free Supabase plan cannot change the email template. With
  custom SMTP later, the link opens the app directly (built, switched by one setting).
- **b) Passkey only in the app** (email sign-in stays on the web).

Recommendation: **a**.

**Your call:**

### D8. Demo workspace in the app

- **a) No demo in the app** (TestFlight testers sign in with their own account).
- **b) "Explore the demo"** like the web (needs a server endpoint to mint a demo session for the app).

Recommendation: **a** for TestFlight; revisit for the App Store review, which needs a demo login
(a demo account's credentials or a demo mode).

**Your call:**

### D9. Start over

- **a) Settings → Start over opens the web's confirmation flow** in an in-app Safari sheet.
- **b) A native confirmation** (needs an app API endpoint; destructive, typed confirmation).

Recommendation: **a** until the web flow is final, never a one-tap action.

**Your call:**

### D10. Web links opening the app

- **a) Only sign-in links open the app** (`/auth/app/*`).
- **b) Also `/questions` and `/timeline` links** (e.g. from notifications or the web) open the app
  on that screen.

Recommendation: **a** now, **b** together with push.

**Your call:**

### D11. iPad

- **a) iPhone only** for v1.
- **b) iPad too** (the web is first-class at 1440 px already).

Recommendation: **a**.

**Your call:**

### D12. TestFlight audience

- **a) Internal testers only** (you and up to 100 people in your App Store Connect team; no Apple
  review).
- **b) External testers** (a public link; needs Beta App Review, a privacy policy URL and a demo
  account).

Recommendation: **a** first.

**Your call:**

### D13. Supabase publishable key in the repo

The app needs the project's publishable key (it is public: the web sends it to every browser).

- **a) Commit it** in `apps/ios/Config/Base.xcconfig`, like a public URL.
- **b) Keep it in an untracked `Config/Secrets.xcconfig`** you create once (SETUP.md step).

Recommendation: **a** (it is not a secret, and CI can then build a working app). Today: **b**.

**Your call:**
