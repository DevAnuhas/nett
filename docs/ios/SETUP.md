# Nett for iPhone: setup, step by step (for a first-time Xcode user)

This walks you from "the code is on my Mac" to "Nett runs on my iPhone 14 Pro" and then to
"testers can install it from TestFlight". Every step says where to click and what success looks
like. Times are for a first run.

| Part | What                                                     | Time      |
| ---- | -------------------------------------------------------- | --------- |
| 0    | Before you start (disk, branch, one key)                 | 10 min    |
| 1    | Xcode in five minutes (what the screens are)             | 5 min     |
| 2    | Sign Xcode into the Arno & Co. team                      | 10 min    |
| 3    | Let Xcode set up signing and capabilities                | 15 min    |
| 4    | Server steps (Supabase redirect URL, app API, AASA file) | 20 min    |
| 5    | Run Nett on your iPhone                                  | 20 min    |
| 6    | Turn on text capture (the iOS 27 automation)             | 10 min    |
| 7    | Upload to TestFlight                                     | 45 min    |
| 8    | (Optional) the Simulator                                 | 30–60 min |

Words used below:

- **Xcode**: Apple's app for building iPhone apps. It is already installed (version 27.2).
- **Project**: the file `apps/ios/Nett.xcodeproj`. Double-clicking it opens Nett in Xcode.
- **Target**: one product the project builds. Nett has three: **Nett** (the app), **NettWidgets**
  (widgets, a placeholder for now) and **NettShare** (the share-sheet extension, a placeholder).
- **Scheme**: what the Run button builds. Ours is called **Nett** and builds all three.
- **Bundle ID**: the app's permanent unique name, `com.arnoandco.nett` (a placeholder until you
  answer A2 in `DECISIONS-FOR-OWNER.md`).
- **Signing**: Apple's proof that an app comes from your team. Xcode does it for you once you sign
  in (Part 2). Nothing was signed overnight.

---

## Part 0: before you start (10 min)

1. **Free disk space.** Open the Apple menu → **About This Mac** → **More Info…** → **Storage**. You
   want at least **15 GB free**. Building Nett uses about 1–2 GB; it lives in `apps/ios/build/`, which
   you can delete any time.
2. **Get the branch.** In Terminal:
   ```sh
   cd ~/Projects/nett
   git fetch origin
   git switch native/ios
   ```
   Success: `git log --oneline -1` shows the newest commit from the PR.
3. **The publishable key.** Nothing to do: the Supabase project's _publishable_ key (public; the
   web sends it to every browser) is committed in `apps/ios/Config/Base.xcconfig` (your call, D13).
   Only to point a build at another Supabase project: copy
   `apps/ios/Config/Secrets.example.xcconfig` to `apps/ios/Config/Secrets.xcconfig` (ignored by git)
   and set the other key there.

## Part 1: Xcode in five minutes

Open `apps/ios/Nett.xcodeproj` (double-click it in Finder, or `open apps/ios/Nett.xcodeproj`).
The first time, Xcode may ask to "Trust and Open" the project: click **Trust and Open**.

The window has four areas:

```
┌──────────────────────────── toolbar: ▶ Run   ■ Stop   [Nett ▸ Any iOS Device]   status ─┐
├───────────────┬──────────────────────────────────────────────┬─────────────────────────┤
│ Navigator     │ Editor                                        │ Inspector               │
│ (files, left) │ (the open file or settings, middle)           │ (details, right)        │
│               │                                               │                         │
├───────────────┴──────────────────────────────────────────────┴─────────────────────────┤
│ Debug area (logs while the app runs, bottom; ⇧⌘Y shows/hides it)                       │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

- **Toolbar** (top): **▶** builds and runs, **■** stops. Next to it, the **scheme and destination**:
  "Nett ▸ Any iOS Device (arm64)". Clicking the right half picks where to run: your iPhone (when
  plugged in) or a Simulator.
- **Navigator** (left): the file list. The blue icon at the top named **Nett** is the project
  itself; clicking it opens the project settings in the editor.
- **Editor** (middle): code, or settings when you clicked the project.
- **Inspector** (right): details of what is selected. ⌥⌘0 shows/hides it.
- **Issue navigator**: the ⚠️ triangle icon at the top of the left column lists errors (red) and
  warnings (yellow) after a build.

The status box in the middle of the toolbar says what Xcode is doing ("Indexing", "Building",
"Build Succeeded"). Xcode also resolves the local package **NettKit** the first time; you see
"Package Dependencies → NettKit" in the navigator. No internet packages are used.

## Part 2: sign Xcode into the Arno & Co. team (10 min)

1. Menu bar: **Xcode → Settings…** (⌘,) → the **Accounts** tab.
2. Click **+** at the bottom left → **Apple Account** → **Continue**, and sign in with the Apple
   Account that belongs to the Arno & Co. LLC developer team.
3. Success: the account appears on the left; on the right, under **Team**, you see
   **Arno & Co. LLC** with role "Admin" or "Account Holder" (Team ID **FMS4W53T57**).

If the team does not show, the Apple Account is not a member: in
[developer.apple.com/account](https://developer.apple.com/account) → **People**, the Account Holder
invites it, then repeat.

## Part 3: let Xcode set up signing and capabilities (15 min)

The project already names the team and lists every capability Nett needs (in the entitlements
files under `apps/ios/Config/`). With "Automatically manage signing" on, Xcode registers the App IDs,
the App Group and the capabilities in your developer account the first time it builds for a
device.

1. In the navigator, click the blue **Nett** project icon. In the editor, under **TARGETS**, click
   **Nett**, then the **Signing & Capabilities** tab at the top.
2. Check: **Automatically manage signing** is ticked; **Team** shows **Arno & Co. LLC**; **Bundle
   Identifier** shows `com.arnoandco.nett`.
3. Below, you see the capability boxes:
   - **App Groups**: `group.com.arnoandco.nett` ticked (if it is red, click the circular arrow ↻ next
     to it, which registers it).
   - **Associated Domains**: `applinks:nettledger.com`, `applinks:nett-ledger.vercel.app`,
     `webcredentials:nettledger.com`, `webcredentials:nett-ledger.vercel.app` (both hosts through the
     move to nettledger.com; the passkeys stay on nett-ledger.vercel.app for good).
   - **Keychain Sharing**: `com.arnoandco.nett.shared`.
   - **Push Notifications**.
4. Repeat for the targets **NettWidgets** and **NettShare** (App Groups and Keychain Sharing only).
5. Success: no red text under Signing. Before an iPhone is connected Xcode may say "No devices
   registered"; that clears in Part 5.

If Xcode reports a capability problem it cannot fix by itself, do it once by hand at
[developer.apple.com/account](https://developer.apple.com/account) → **Certificates, Identifiers &
Profiles**:

- **Identifiers → +** → **App IDs** → **App** → Bundle ID "Explicit" `com.arnoandco.nett`; tick **App
  Groups**, **Associated Domains**, **Push Notifications** → **Continue** → **Register**. Repeat for
  `com.arnoandco.nett.widgets` and `com.arnoandco.nett.share` (App Groups only).
- **Identifiers → +** → **App Groups** → `group.com.arnoandco.nett` → **Register**. Then open each of
  the three App IDs → **App Groups** → **Configure** → tick the group → **Save**.

## Part 4: server steps (20 min)

These need the PRs from the night merged first (the app API and the AASA file; see the PR
descriptions). Do them with the main Nett thread or in Terminal.

1. **Allow the app's sign-in link.** Supabase dashboard → **Authentication** → **URL
   Configuration** → **Redirect URLs** → **Add URL** → `nett://auth/callback` → **Save**.
   Success: it is in the list next to the web's URLs. **It stays there for good**, spelled exactly
   so: every sign-in email the app asks for redirects to it, before and after the Resend cutover,
   and the branded template marks its link `via=app` (so it opens the app) only for that exact
   redirect. Without it GoTrue falls back to the Site URL and the email's link opens the web.
2. **Deploy the app API** (after the app-API PR is merged):
   ```sh
   supabase db push                # adds nett.app_rate and nett.apns_tokens
   bun run deploy:functions        # deploys ingest, mcp and the new app function
   ```
   Success: `curl -s https://qvyiwmqswyertmqhqugc.supabase.co/functions/v1/app/v1/me` answers
   `{"error":{"code":"unauthorized",…}}` (it needs a signed-in app, so this is the right answer).
3. **Publish the apple-app-site-association file** (after the AASA PR is merged and the web is
   deployed). It tells iOS that nett-ledger.vercel.app trusts the app for passkeys and sign-in
   links.
   ```sh
   curl -sI https://nett-ledger.vercel.app/.well-known/apple-app-site-association
   ```
   Success: `HTTP/2 200` and `content-type: application/json` (not a redirect to `/sign-in`). Apple
   copies the file to its CDN within a few hours:
   `https://app-site-association.cdn-apple.com/a/v1/nett-ledger.vercel.app` shows the same JSON once
   it has. Until then passkeys in the app may say "not associated"; Part 5 step 6 has the developer
   shortcut that skips the wait. The web thread owns this file on **both** hosts; once nettledger.com
   is live, the same two checks with `nettledger.com` in place of `nett-ledger.vercel.app` must pass
   too.
4. **The Resend cutover: nothing to flip in the app, but it needs this build on the iPhone.** The
   app has no sign-in mode (4 Dec 2026, `docs/ios/ARCHITECTURE.md` §3.2): every build from this
   version on asks for the same email and handles both kinds of link, so it signs in today (the
   email has only Supabase's link, which goes through Safari) and after the cutover (the branded
   email adds a 6-digit code and a link that opens Nett directly), with no change and no rebuild
   on the day.
   - **Before the cutover, install a build of this version or later** on every iPhone that should
     keep signing in by email (Part 5: Run from a checkout that has it). How to tell: tap "Email me
     a sign-in link"; "Check your email" shows **"Or type the 6-digit code if your email shows
     one"** under Open Mail. If it does not, the installed build is older: run Nett from Xcode
     again. (Settings → Version and Build say 1.0 (1) for every local build, so they cannot tell.)
     An older build keeps signing in by today's link through Safari, but it cannot use the code,
     and the new email's link opens the web instead of it.
   - **What the cutover needs from the web thread**, not from the app: custom SMTP on Resend with
     the branded templates (the 6-digit code, and
     `https://<host>/auth/confirm?token_hash={{ .TokenHash }}&type=email` with `&via=app` only when
     `{{ .RedirectTo }}` is exactly `nett://auth/callback`), and the apple-app-site-association file
     on both hosts claiming `/auth/confirm` only with `token_hash` and `via=app` (§11).
   - The domain nettledger.com is prepared in the app (associated domains, sign-in link hosts) but
     nothing switches to it here: DNS, Vercel, Supabase's Site URL and the passkey settings are not
     changed by this step. The passkey relying party stays `nett-ledger.vercel.app` for good.
   - **Success today:** "Email me a sign-in link" brings Supabase's email; its link opens in Safari,
     then "Open in Nett?" → Open signs in. **Success once Resend is live:** the email shows a
     6-digit code; typing it on "Check your email" (or tapping it above the keyboard) signs in, and
     tapping the email's link on the iPhone opens Nett, not Safari. Both on the same installed
     build.

## Part 5: run Nett on your iPhone (20 min)

No Simulator is needed for this.

1. **Developer Mode on the iPhone.** iPhone **Settings → Privacy & Security → Developer Mode** →
   on → **Restart** → after the restart, tap **Turn On** and enter the passcode. (If "Developer Mode"
   is missing, plug the iPhone into the Mac once with Xcode open; it appears.)
2. **Plug the iPhone into the Mac** with a cable. On the iPhone, tap **Trust** and enter the
   passcode. In Xcode the status may say "Preparing iPhone…" for a few minutes the first time.
3. **Pick the iPhone.** Toolbar: click the destination (right half of "Nett ▸ …") → under **iOS
   Device**, choose your iPhone.
4. **Press ▶ (Run)** (⌘R). Xcode builds (1–3 minutes the first time), installs and opens Nett on the
   phone. The first time, Xcode registers the phone and creates the signing profile on its own.
   - If the iPhone says **"Untrusted Developer"**: iPhone **Settings → General → VPN & Device
     Management** → the Arno & Co. developer app → **Trust**. Press ▶ again.
5. **Success:** Nett opens on the sign-in screen. Tap **Sign in with a passkey**: the iPhone offers
   the passkey you made on the web (Face ID). You land on Home (or on Setup the first time, which
   mirrors the web's onboarding). The tab bar is Home · Timeline · Questions · More, with a
   separate + to its right.
   - **The lock on a new install:** Nett does not lock. Setup first asks **"Lock Nett with Face
     ID?"**: **Enable Face ID** asks for Face ID once and turns the lock on; **Not now** leaves it
     off. It is asked once; Settings → Lock with Face ID changes it later. Updating an install that
     already had the lock keeps it on, without asking.
6. **If the passkey sheet says the app is not associated with the domain** (the AASA file is not on
   Apple's CDN yet): iPhone **Settings → Developer → Associated Domains Development** → on. Then in
   `apps/ios/Config/Nett.entitlements` add `?mode=developer` to both domains (e.g.
   `webcredentials:nett-ledger.vercel.app?mode=developer`), Run again. Remove it before TestFlight.
7. **Email link instead:** type your email → **Email me a sign-in link** → open the email on the
   iPhone → tap the link → Safari opens briefly and asks **"Open in Nett?"** → **Open**. (Part 4
   step 1 must be done.)

To stop the app: **■** in Xcode. To see what it logs: the debug area at the bottom (⇧⌘Y).

## Part 6: turn on text capture (10 min)

Nett for iPhone saves bank texts with its own **Save to Nett** action (no token to paste). In Nett:
**More → Settings → Text capture**.

1. **This iPhone** is already connected: one device named after the model (e.g. "iPhone 14 Pro").
2. Tap **Test it**. Success: "Connected · just now". Nothing is stored; the server only notes that
   this iPhone was heard from.
3. **If you used the web's Nett Shortcut before**, turn its automation off first:
   Shortcuts → Library → the old **Nett** shortcut → Edit → › on the first line → Automation off.
   Otherwise every bank text is sent twice.
4. **Sign the prebuilt automation once, on this Mac** (it is built but unsigned; signing needs your
   Mac, not the developer account):
   ```sh
   shortcuts sign --mode anyone \
     --input apps/ios/Shortcut/nett-automation.unsigned.shortcut \
     --output apps/web/public/shortcuts/nett-app-automation.shortcut
   ```
   Success: the file exists and starts with `AEA1`
   (`head -c 4 apps/web/public/shortcuts/nett-app-automation.shortcut`). It must be served at
   `https://nett-ledger.vercel.app/shortcuts/nett-app-automation.shortcut`, which is where the app's
   **Add the automation** button points: commit it through a small web PR (the main thread's), with
   the same download headers as the other `.shortcut` files.
5. **Add it on the iPhone:** in Nett, Text capture → **Add the automation** → Shortcuts opens →
   **Add Shortcut**. Then turn it on (iOS 27: an automation is a shortcut whose first line is its
   trigger): Shortcuts → **Library** → the new automation → **Edit** → tap **›** on the first line
   ("When I receive a message where Message contains ' '") → **Automation** on → **Confirm Before
   Run** off → **Allow Running When Locked** on → back. The guide in the app shows each screen.
6. **Check it:** in Shortcuts, run it once by hand with any text and choose **Always Allow** if iOS
   asks to let it use Nett, so the first real alert does not wait on that question.

What can only be checked on the phone: that the trigger passes the message text and sender to Save
to Nett as expected (the file is built the way exported shortcuts look; Apple does not document the
format). If the imported automation looks wrong, build it by hand in Shortcuts: New Shortcut → add
the trigger **When I receive a message**, Message contains a space → action **Save to Nett** with
Message = Shortcut Input's Content, Sender = Shortcut Input's Sender.

## Part 7: upload to TestFlight (45 min)

1. **Create the app record** (once): [appstoreconnect.apple.com](https://appstoreconnect.apple.com)
   → **Apps** → **+** → **New App** → Platform iOS, Name `nett` (or your A1 choice), Primary language
   English (U.K.), Bundle ID `com.arnoandco.nett` (it is in the list after Part 3), SKU `nett-ios` →
   **Create**.
2. **Archive.** In Xcode's toolbar, set the destination to **Any iOS Device (arm64)**. Menu **Product
   → Archive**. It builds a release version (3–5 minutes) and opens the **Organizer** window.
3. **Upload.** In the Organizer, the new archive is selected → **Distribute App** → **App Store
   Connect** → **Distribute** (Xcode uploads with automatic signing). Success: "Upload Successful".
4. **Wait for processing** (10–30 minutes): App Store Connect → Nett → **TestFlight**. The build
   appears with "Processing", then a yellow "Missing Compliance" only if the export question was not
   answered (the project already declares it uses no special encryption, so it should not).
5. **Testers.** TestFlight → **Internal Testing** → **+** → a group "Team" → add yourself → the build.
   On the iPhone, install **TestFlight** from the App Store and open the invite email.

Each new upload needs a higher build number: in `apps/ios/Config/Base.xcconfig`, raise
`CURRENT_PROJECT_VERSION` by one.

## Part 8 (optional): the Simulator

Only needed for Xcode's live **Previews** (the canvas that draws a screen as you edit it) or to run
without the phone. It is a large download: **Xcode → Settings… → Components** → **iOS 27.2
Simulator** → **Get** (about 8–9 GB download, about 20 GB free needed while installing). With ~20 GB
free today, skip it until you have cleaned space.

## When something goes wrong

- **Red errors after ▶:** click the ⚠️ issue navigator (left column, triangle icon) and read the
  first error. "Signing for 'Nett' requires a development team": Part 3 step 2. "No profiles for
  'com.arnoandco.nett' were found": tick "Automatically manage signing" again, or Part 3 by hand.
- **Clean build:** menu **Product → Clean Build Folder** (⇧⌘K), then ▶.
- **Disk filling up:** quit Xcode and delete `apps/ios/build/` and
  `~/Library/Developer/Xcode/DerivedData/`.
