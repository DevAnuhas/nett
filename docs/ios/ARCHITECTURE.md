# Nett for iPhone: architecture (the iOS contract)

This file pins every contract the iPhone app, its extensions and its server API build against. It
extends `docs/ARCHITECTURE.md` (read that first: money, ledger, questions, ingest, D-numbers). Code
that disagrees with this file is a bug in one or the other: fix the code, or change this file and
the code in the same commit, with a line in §16 (iOS decisions).

The web app stays the desktop experience. On the iPhone, Nett is a native SwiftUI app that feels
first-party: system components, SF Pro and SF Symbols, Liquid Glass from the system, no custom
design system.

**What is decided and what is not.** §1–§9 and §11–§14 are foundations (identifiers as
placeholders, API, auth, storage, SMS capture, tests). The owner decided on 4 Dec 2026: the dark
palette ("Deep forest"), the navigation (the web's phone navigation, natively), **full web parity in
the first TestFlight build**, a Face ID / Touch ID lock as a user choice in Settings, and the Safe to
spend widget on the Home Screen and Lock Screen in the first build. Every other product or design
choice is a question in `docs/ios/DECISIONS-FOR-OWNER.md`; where a builder needs an answer to
proceed, it implements the recommendation and marks it **proposed** there.

---

## 1. Identifiers

| What                     | Value                                                                                               |
| ------------------------ | --------------------------------------------------------------------------------------------------- |
| Team                     | Arno & Co. LLC, `DEVELOPMENT_TEAM = FMS4W53T57`                                                     |
| App bundle id            | `com.arnoandco.nett`                                                                                |
| Widget extension         | `com.arnoandco.nett.widgets`                                                                        |
| Share extension          | `com.arnoandco.nett.share`                                                                          |
| App Group                | `group.com.arnoandco.nett`                                                                          |
| Keychain access group    | `$(AppIdentifierPrefix)com.arnoandco.nett.shared` (= `FMS4W53T57.com.arnoandco.nett.shared`)        |
| App's own Keychain group | `$(DEVELOPMENT_TEAM).$(PRODUCT_BUNDLE_IDENTIFIER)`: the pending email sign-in only (§3.2)           |
| URL scheme               | `nett` (`nett://auth/callback`, `nett://open/...`)                                                  |
| Associated domains       | `applinks:` and `webcredentials:` on `nettledger.com` and `nett-ledger.vercel.app` (§3.2, §11)      |
| Push                     | `aps-environment = development` in the file (Xcode export switches it to production for TestFlight) |
| Deployment target        | iOS 26.0 (Liquid Glass APIs; built with the iOS 27.2 SDK, Xcode 27.2)                               |
| Swift                    | Swift 6 language mode, strict concurrency, zero warnings                                            |
| Display name             | `Nett`                                                                                              |
| Supabase project         | `https://qvyiwmqswyertmqhqugc.supabase.co`                                                          |
| App API base             | `https://qvyiwmqswyertmqhqugc.supabase.co/functions/v1/app`                                         |
| Ingest                   | `https://qvyiwmqswyertmqhqugc.supabase.co/functions/v1/ingest` (existing, §8.2 of the main doc)     |

Configuration lives in `apps/ios/Config/*.xcconfig` and reaches code through `Info.plist` keys
`NettSupabaseURL`, `NettSupabasePublishableKey` (public by design: it is in the web bundle),
`NettAppAPIURL`, `NettIngestURL`, `NettWebURL` (`https://nett-ledger.vercel.app` until the cutover), `NettAppGroup`,
`NettKeychainGroup`, `NettURLScheme` and the email's sign-in link `NettSignInLinkHosts` (space-separated),
`NettSignInLinkPath`, `NettSignInLinkType`, `NettSignInLinkVia` (§3.2; there is no sign-in mode key). The web's hosts are
`NETT_DOMAIN_HOST` (`nettledger.com`, prepared, not switched) and `NETT_VERCEL_HOST` (`nett-ledger.vercel.app`, serving
through the move) in `Config/Identity.xcconfig`. Nothing secret is ever in the app bundle.

## 2. Repository layout and ownership

```
apps/ios/
  Nett.xcodeproj                 hand-made, objectVersion 77, file-system-synchronized groups (no generator)
  Config/                        xcconfigs (Identity = every placeholder identifier), Info.plists, entitlements (not in any target)
  Nett/                          app target (synchronized group)
    App/                         NettApp, RootView, AppModel, app lock, deep links, MainTabView
    Features/<Feature>/          SwiftUI screens (Home, Questions, Timeline, Accounts, Add, People,
                                 Plan, Rules, Settings, SignIn, Capture)
    Components/                  UndoSnackbar, AmountKeypad, InstitutionLogo, ...
    Intents/                     SaveToNettIntent, TestSaveToNettIntent, AppShortcuts
    Resources/                   Assets.xcassets (AppIcon, Institutions/)
  Shared/                        sources compiled into the app AND the widget extension (Palette, MoneyText, CountCashIntent)
  NettWidgets/                   widget extension (Safe to spend: Home + Lock Screen; Count cash button)
  NettShare/                     share extension (CSV/XLSX statements -> import result)
  NettKit/                       Swift package: all logic, `swift test` on macOS (no simulator)
    Sources/NettKit/
      Models/                    Codable DTOs mirroring packages/server/src/contracts.ts
      Money/                     Money, MoneyFormatter (== core formatMoney), AmountInput (keypad)
      API/                       NettAPI protocol, Endpoint, APIError, LiveNettAPI (URLSession)
      Auth/                      GoTrue client: email code, PKCE link, token hash, refresh, passkey JSON; SessionManager
      Storage/                   KeychainStore, SharedSnapshotStore (App Group)
      SMS/                       SMSFilter + SMSPatterns (generated from shortcut/manifest.json)
      Ingest/                    IngestClient (device token, test alert)
      Device/                    DeviceModelName (machine id -> "iPhone 14 Pro")
      Mock/                      MockNettAPI + SampleData (previews, UI work, tests)
      App/Navigation/            Router + AppRoute (tabs, stacks, sheets)
      Institutions/              Monogram, InstitutionMark (logo or monogram, one rule for banks and wallets), InstitutionTile
      Design/                    shared components: buttons, ActionTone, LabeledFieldRow, MainTabBarLayout
      Features/<Feature>/        @Observable view models, one folder per feature
    Tests/NettKitTests/          Swift Testing suites + Fixtures/
  Shortcut/                      the iOS 27 automation shortcut source (signed later by the owner)
  scripts/                       bun scripts: export fixtures (money vectors, SMS corpus), copy logos, icons
  build/                         DerivedData and products (gitignored)
packages/app-api/                @nett/app-api: the versioned app API (runtime-agnostic, Node + Deno)
supabase/functions/app/          thin Deno adapter for @nett/app-api
supabase/migrations/<ts>_app_*   additive: app API rate limit, APNs tokens
apps/web/public/.well-known/apple-app-site-association   the web thread's, on both hosts (§11)
docs/ios/                        this file, SETUP.md, API fixtures notes
.github/workflows/ios.yml        swift test + unsigned build on a macOS runner
```

Builders edit only the paths their brief names. The orchestrator owns this file, `Nett.xcodeproj`
after the foundation lands, `NettKit/Package.swift`, and the merge.

## 3. Sign-in and sessions

All auth talks to Supabase Auth (GoTrue) directly over HTTPS with `apikey: <publishable key>`,
`Content-Type: application/json;charset=UTF-8` and `X-Supabase-Api-Version: 2024-01-01` (as auth-js
sends it; it makes error bodies carry a string `code`); there is no supabase-swift dependency. Endpoints (`<SUPABASE>/auth/v1`):

| Purpose                      | Call                                                                                                                                                                                                                        |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Passkey options              | `POST /passkeys/authentication/options` `{}` -> `{ challenge_id, options: PublicKeyCredentialRequestOptionsJSON }`                                                                                                          |
| Passkey verify               | `POST /passkeys/authentication/verify` `{ challenge_id, credential: AuthenticationResponseJSON }` -> session                                                                                                                |
| Add a passkey (signed in)    | `POST /passkeys/registration/options` `{}` (Bearer) -> `{ challenge_id, options: CreationOptionsJSON }`; `POST /passkeys/registration/verify` `{ challenge_id, credential: RegistrationResponseJSON }`                      |
| List / rename / delete       | `GET /passkeys`, `PATCH /passkeys/:id { friendly_name }`, `DELETE /passkeys/:id` (Bearer)                                                                                                                                   |
| Sign-in email (the only one) | `POST /otp?redirect_to=nett://auth/callback` `{ email, create_user: true, code_challenge, code_challenge_method: "s256" }` -> `200 {}` (exactly this redirect string: the branded template marks its link `via=app` for it) |
| Exchange today's link        | `POST /token?grant_type=pkce` `{ auth_code, code_verifier }` -> session (`nett://auth/callback?code=…`)                                                                                                                     |
| Verify the branded link      | `POST /verify` `{ type: "email", token_hash }` -> session (`https://<host>/auth/confirm?token_hash=…&type=email&via=app`; the hash as the link carries it, `pkce_…`)                                                        |
| Verify a typed code          | `POST /verify` `{ type: "email", email, token }` -> session (the 6-digit code in the branded email)                                                                                                                         |
| Explore the demo             | `POST /verify` `{ type: "magiclink", token_hash }` -> session, with the hash the app API's `POST /v1/demo/session` minted (§3.4)                                                                                            |
| Refresh                      | `POST /token?grant_type=refresh_token` `{ refresh_token }`                                                                                                                                                                  |
| Sign out                     | `POST /logout?scope=local` (Bearer)                                                                                                                                                                                         |

Credential JSON follows WebAuthn Level 3 `toJSON()` (what auth-js sends): base64url fields
`id`, `rawId`, `response.{clientDataJSON, authenticatorData, signature, userHandle}` (assertion) or
`response.{clientDataJSON, attestationObject}` (registration), `type: "public-key"`,
`clientExtensionResults: {}`, `authenticatorAttachment: "platform"`.

### 3.1 Passkeys (primary)

`ASAuthorizationPlatformPublicKeyCredentialProvider(relyingPartyIdentifier: <the server's rpId>)`: the
app never names a relying party itself, it uses `options.rpId` (sign-in) and `options.rp.id` (add a
passkey) as GoTrue sends them. It accepts only the hosts in `NETT_PASSKEY_RP_HOSTS`, exactly its
`webcredentials` domains (`GoTrueClient`; `AppBundleTests` holds the two lists equal), and
refuses options naming any other relying party or none (an app has no origin to fall back on); iOS
refuses one that is not a `webcredentials` domain too. The RP id is `nett-ledger.vercel.app` **for good** (D-020; owner, 4
Dec 2026): existing passkeys are bound to it, so it never moves to nettledger.com (the web reaches it
from nettledger.com through Related Origin Requests), and both hosts stay `webcredentials` domains.
Passkeys the owner made on the web in Safari (synced by iCloud Keychain) work in the app on day one. iOS reports `clientDataJSON.origin =
https://nett-ledger.vercel.app` for an associated-domain app, which GoTrue's `rp_origins` already
lists. Sign-in offers the passkey sheet on a button tap and through AutoFill-assisted requests on the
email field (`performAutoFillAssistedRequests`); a background AutoFill failure stays quiet (#24).
After an email sign-in, the app offers to add a passkey once ("Not now" remembered 30 days), never
in the demo.

### 3.2 Email sign-in

**There is no mode** (approved by the orchestrator and the web thread, 4 Dec 2026; the earlier
`NETT_EMAIL_SIGN_IN_MODE` switch is gone). Every build sends one request and handles what either
kind of email brings back, so a build installed before the Resend cutover keeps working after it,
with no rebuild and no flip on the day.

- **One send, always.** "Email me a sign-in link" sends `POST /otp?redirect_to=nett://auth/callback`
  `{ email, create_user: true, code_challenge, code_challenge_method: "s256" }` with a fresh S256
  pair (a resend to the same address within 15 minutes reuses the pending one, so either email's
  link works). The verifier, the address and the time are kept (`PendingPKCEStore`, memory +
  Keychain, 15 minutes), in the **app's own Keychain group** (`NettAppKeychainGroup`, team prefix +
  bundle id), never the group the share extension reads; an item left in the old shared place is
  dropped at launch. The 15 minutes are this iPhone's clock, and a resend reuses the
  verifier: both accepted, since GoTrue's own expiry and single use still apply. `nett://auth/callback` must be in the hosted project's Redirect URLs, or
  GoTrue falls back to the Site URL: the link would then open the web, and the template would not
  add `via=app`.
- **Today's email** (Supabase's default template on the built-in mailer, D-046) has **only a link**,
  `…/auth/v1/verify?token=pkce_…&type=magiclink&redirect_to=nett://auth/callback`. It verifies in
  Safari, which hands `nett://auth/callback?code=…` to the app ("Open in Nett?"); the app exchanges
  the code with the kept verifier (`POST /token?grant_type=pkce`).
- **The branded email** (after the cutover: custom SMTP on Resend, the web thread's templates) adds
  the **6-digit code** and the link `https://<host>/auth/confirm?token_hash={{ .TokenHash }}&type=email&via=app`.
  The template adds `via=app` only when `{{ .RedirectTo }}` is exactly `nett://auth/callback`, and
  the web's apple-app-site-association claims `/auth/confirm` only with `token_hash` **and**
  `via=app` (§11), so that link opens the app; the app verifies it with
  `POST /verify { type: "email", token_hash }`, the hash passed through as the link carries it.
  Under PKCE GoTrue's hash is `pkce_` + hex(SHA-224(email + code)); the unprefixed form is refused
  (proved on the local stack, `docs/ios/EMAIL-SIGN-IN-PROOF.md`). Hosts (`nettledger.com`,
  `nett-ledger.vercel.app`: SiteURL stays the Vercel host until the cutover, and older emails keep
  pointing there), path (`/auth/confirm`), type (`email`) and the `via` value (`app`) come from
  `Config/Identity.xcconfig` through Info.plist, never from code.
- **The code is the secondary path.** "Check your email" leads with the link (Open Mail is its one
  primary button) and always shows the code field under "Or type the 6-digit code if your email
  shows one": `.textContentType(.oneTimeCode)` (Mail's AutoFill above the keyboard), only digits
  kept (any script's decimal digits as ASCII, at most six, so a pasted "123 456" or "Your code:
  123456" works), checked by itself at the sixth digit with `POST /verify { type: "email", email,
  token }`; "Sign in" shows once six digits are in. The field never takes the keyboard by itself
  (today's email has no code). A typed code needs no pending request (the person typed the address
  and the code); the session must still be for that address, and nobody may be signed in.
- **After a relaunch** (Nett closed while the person was in Mail), the screen opens on "Check your
  email" again for the email sent in the last 15 minutes, so its code can still be typed and the
  resend countdown goes on; nothing is sent. Once per launch, never over an address being typed.
- **Rate limits** keep the D-046 wording: production sends only 2 sign-in emails an hour
  project-wide ("Nett can only send a few sign-in emails an hour right now…"), GoTrue's 60 s
  per-address wait counts down live, and the per-IP limiter's seconds come from `Retry-After`.

Any app can open a `nett://` URL, and any email can link to the web's hosts, so the app completes a
**link**, of either shape, only when this iPhone asked for it (security review, 4 Dec;
`SignInService`), in this order:

1. Not a sign-in link asked for in the app: refused in words, no request, no session. Another
   email's type on the path (`recovery`, `invite`, `email_change`, anything but `email`): "That link
   isn't for signing in…". No `via`, or another value: asked for on the web, "That sign-in link is
   for the web…". A repeated or malformed parameter is not a link at all.
2. Someone is signed in: refused (a link never switches accounts; the gate drops one that arrives
   then).
3. Nothing pending on this iPhone: "Open the link on the iPhone that asked for it". Pending but past
   its 15 minutes: "That sign-in link has expired…". Both before any request. A code link also needs
   the pending verifier.
4. The session it gives is for another address: logged out at once, never stored, refused; the
   person's own link still works.
5. At launch, before the session is known: the gate keeps the link and completes it once the app
   knows nobody is signed in. (The app lock is never up while signed out, `AppLock`, so the launch
   is the only wait.)

The same link opened twice completes once: a second open while the first is finishing waits for it
and gets its outcome; one after it worked is quietly done only while that person is still signed
in, refused as used ("That sign-in link has expired or was already used…") once nobody is, and
refused while someone else is. Every sign-in route (link, code, passkey) stores its
session only if nobody is signed in, in one step, and ends the pending email sign-in; a session the
iPhone will not keep (another route finished first, the Keychain refused it, another address) is
ended at GoTrue (`/logout`, scope local). The pending sign-in is otherwise cleared by sign-out.
Tests: `SignInServiceTests` ("guard: …", every guard for both shapes and both hosts),
`SignInLeftoversTests`, `AppGateTests` (signed in, locked, launch), `AuthCallbackTests`
(parsing, percent-encoded hosts refused), `SignInModelTests`, `AppBundleTests` (no mode anywhere;
entitlements only from variables; the passkey relying parties equal the `webcredentials` domains).

### 3.3 Session storage

- Session = `{ accessToken, refreshToken, expiresAt (unix s), userId, email }`, JSON in the Keychain:
  service `com.arnoandco.nett.session`, account `supabase`, access group above,
  `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly` (never synced, never restored to another
  phone). The share extension reads it through the shared access group; the widgets have no Keychain
  group at all (they read the App Group snapshot, I-008).
- `SessionManager` (actor) hands out a valid access token: refreshes when < 60 s remain, one refresh
  in flight at a time, and signs out locally when the refresh token is rejected (400/401).
- **Sign out** (Settings, `.confirmationDialog`, destructive): revokes this phone's device token
  (`DELETE /v1/devices/:id`, so texts stop flowing), removes the push token (kept and retried at the
  next launch or registration when the server cannot be reached; the app also unregisters from APNs,
  so the old token stops working), calls `/logout?scope=local`, deletes the Keychain items (session,
  device, a pending email link) and the App Group snapshot, reloads widgets.
- **After Delete account** (`deleted`): nothing is sent anywhere. The deletion's first step already
  revoked the device and removed the push token, and every session ended with the account, so the
  app forgets the Keychain session without `/logout`, deletes the device item, forgets the
  registered push token, removes the account's own choices (lock, setup, text capture), a pending
  email link and the App Group snapshot, then shows "Your account is deleted" (the web's
  /account-deleted words; the "files left" wording when the sweep failed) until "Back to sign in".
- **Delete account refused with 401** (a retry after an answer lost on its way back finds every
  session ended with the account): the same local sign-out, past the session guard (no `/logout`),
  keeping the account's choices in case it still exists; sign-in says "You're signed out. Your
  account was deleted or is being deleted; signing in again will show whether it still exists."
- **App lock** (Settings, off by default): Face ID / Touch ID / passcode through
  `LAContext.evaluatePolicy(.deviceOwnerAuthentication)` when the app returns after 60 s or more in the
  background, and at launch. A privacy cover hides content in the app switcher whenever lock is on.

### 3.4 Explore the demo (D8)

The web's "Explore the demo", under every step of the sign-in screen with the web's line under it
("A sample workspace with invented banks, merchants and people. It resets every night.").
`SignInService.signInDemo()`, signed out only: the app API's `POST /v1/demo/session` (no token,
API.md "Explore the demo") mints the demo account's one-time token, then GoTrue `POST /verify`
`{ type: "magiclink", token_hash }` gives the session, kept like any sign-in's. No password and no
session pass through the app API. Auth keeps one magic-link token per account and every mint
replaces it, so a token GoTrue refuses as used was replaced by another visitor's mint: the app asks
once more, as the web's `signInDemoAction` tries twice. Any refusal by the app API (the demo not
set up, the server), or a second stale token, says the web's words, "The demo is not available right
now. Sign in with your email instead." (`AuthError.demoUnavailable`, held equal to `@nett/core`
`demo-words.ts`). Auth's own refusals of the token (a 5xx, a rate limit) and no connection keep
sign-in's own words and are not retried; a cancel says nothing.
It is not an email sign-in, so no passkey is offered after it; inside, the demo profile turns off
what the web turns off (setup, the Face ID offer, devices, passkeys, agent tokens, Start over,
Delete account), and Sign out ends it as usual.

## 4. App API (`/functions/v1/app/v1/...`)

### 4.1 Rules

- **Auth:** `Authorization: Bearer <Supabase access token>`. Verified like MCP OAuth tokens
  (`packages/mcp/src/auth.ts`): JWKS, issuer `<SUPABASE>/auth/v1`, audience `authenticated`, ES256 /
  RS256 / EdDSA only, `exp` + `sub` required. **Refused:** tokens with a `client_id` claim (an MCP
  OAuth client is not the app), `is_anonymous: true`, a role other than `authenticated`, and a token
  whose session has ended, names none, is someone else's or an OAuth client's
  (`nett.sign_in_session_is_active(session, user)` on every request, D-090, D-118).
  Failure -> `401 {"error":{"code":"unauthorized",...}}`. When the key set or the session check
  can't answer: `503 unavailable` with `Retry-After`, never 401. The one exception is `POST
  /v1/demo/session`, which takes no token (a `public` route, API.md B-013).
- **Actor:** `{ type: 'web', userId: sub, id: <session_id claim>, label: 'Nett for iPhone' }`. Every
  call runs through `withUser` (RLS, D-002/D-021). Mutations go through `audited` with action
  `app.<name>` (names below); reads are not audited (the web does not audit reads either).
- **Same behaviour as MCP:** inputs are validated with `@nett/mcp`'s `effectiveSchemas` where a tool
  exists, and handlers call the same `@nett/server` use-cases (reusing `TOOLS[...].run` where the
  semantics are identical). Differences are listed per endpoint (e.g. `source: 'manual'`).
- **Versioning:** path `/v1/`. Additive changes only (new fields, new endpoints). A breaking change
  is `/v2/`. Dropping a field no shipped build reads is not breaking, proven by decoding the new
  fixture with every shipped NettKit that has the field (for Start over's `rows`, every NettKit
  since #56: D-114); "shipped" means merged to main, as D-114 uses it. The client sends
  `X-Nett-Client: ios/<CFBundleShortVersionString> (<CFBundleVersion>)`.
- **JSON:** camelCase keys exactly as `contracts.ts`; dates `YYYY-MM-DD`; instants ISO 8601. Every
  Money is `{ minor, currency, formatted }` (`withFormattedMoney`); the app formats with its own
  `MoneyFormatter` (proven equal to `formatMoney`) and ignores `formatted` except in tests.
- **Errors:** `{ "error": { "code": string, "message": string } }`. Status: `invalid_input` 400,
  `unauthorized` 401, `permission_denied` 403, `not_found` 404, `method_not_allowed` 405, `conflict`
  409, `payload_too_large` 413, `unsupported` 422, `rate_limited` 429 (+ `Retry-After` seconds),
  anything else `internal` 500 with a generic message (never internals).
- **Limits:** body <= 7,500,000 bytes (base64 files), JSON elsewhere <= 64 KB; per user 120 requests a
  minute and 20 writes a minute, atomic in Postgres (new table `nett.app_rate`, like
  `nett.ingest_rate`). Demo users: everything the web refuses in the demo is refused here too
  (devices, push tokens).
- **CORS:** none (native client only). `OPTIONS` -> 405.

### 4.2 Endpoints

Types are `contracts.ts` names unless defined in §4.3. `?` = optional.

| Method + path                                         | Request                                                                                                  | Response                                                    | Server                                                                                                                       | Audit                                                            |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `GET /v1/home`                                        | `?queueLimit` (default 6, max 20)                                                                        | `HomeView`                                                  | safe to spend, places, holdings, queue, cycleSpending, profile                                                               | —                                                                |
| `GET /v1/me`                                          | —                                                                                                        | `ProfileView` (+ `trackFrom?`)                              | `access.getProfile`                                                                                                          | —                                                                |
| `PATCH /v1/me`                                        | `ProfilePatch` (display name, push threshold, digest hour, cash-check day, `trackFrom?` + `onboarding?`) | `ProfileView`                                               | `access.updateProfile`                                                                                                       | `app.update_profile`                                             |
| `GET /v1/accounts`                                    | —                                                                                                        | `AccountsView`                                              | = MCP `get_balances` + `systemRole` (named lists)                                                                            | —                                                                |
| `POST /v1/accounts`                                   | `CreateAccountInput`                                                                                     | `AccountSummary`                                            | `accounts.createAccount`                                                                                                     | `app.create_account`                                             |
| `GET /v1/accounts/:id`                                | —                                                                                                        | `AccountDetail`                                             | balances + `listTransactions({accountId, limit: 20})`                                                                        | —                                                                |
| `GET /v1/institutions`                                | —                                                                                                        | `{ institutions: InstitutionView[] }`                       | `INSTITUTIONS` + `institutionSupport`                                                                                        | —                                                                |
| `GET /v1/transactions`                                | query = `TransactionFilter` (`state`/`kind` comma lists)                                                 | `Page<TransactionListItem>`                                 | = MCP `list_transactions`                                                                                                    | —                                                                |
| `GET /v1/transactions/:id`                            | —                                                                                                        | `TransactionDetail`                                         | `transactions.getTransaction`                                                                                                | —                                                                |
| `POST /v1/transactions`                               | `AddTransactionInput` (source forced `manual`)                                                           | `TransactionDetail`                                         | `entries.addTransaction`                                                                                                     | `app.add_transaction`                                            |
| `PATCH /v1/transactions/:id`                          | `EditTransactionInput` minus `transactionId`                                                             | `TransactionDetail`                                         | `entries.editTransaction`                                                                                                    | `app.edit_transaction`                                           |
| `GET /v1/questions`                                   | `?limit` (default 50, max 200)                                                                           | `ReviewQueue`                                               | = MCP `get_review_queue`                                                                                                     | —                                                                |
| `GET /v1/questions/:id`                               | —                                                                                                        | `QuestionCard`                                              | `review.getQuestion`; open questions only, else 404                                                                          | —                                                                |
| `POST /v1/questions/:id/answer`                       | `QuestionAnswer` (`optionId` xor `custom`, `saveAsRule?`)                                                | `AnswerQuestionResult`                                      | = MCP `resolve_question`                                                                                                     | `app.resolve_question`                                           |
| `POST /v1/question-groups/answer`                     | `AnswerGroupInput`                                                                                       | `AnswerGroupResult`                                         | = MCP `resolve_group`                                                                                                        | `app.resolve_group`                                              |
| `GET /v1/rules`                                       | —                                                                                                        | `{ rules: RuleView[] }`                                     | `review.listRules`                                                                                                           | —                                                                |
| `POST /v1/rules/:id/undo`                             | —                                                                                                        | `UndoRuleResult`                                            | = MCP `undo_rule`                                                                                                            | `app.undo_rule`                                                  |
| `POST /v1/imports`                                    | `{ fileName, mimeType?, contentBase64, accountId? }`                                                     | `ImportResult`                                              | = MCP `import_statement` (via `web`)                                                                                         | `app.import_statement`                                           |
| `GET /v1/imports/:id`                                 | —                                                                                                        | `ImportResult`                                              | `imports.getImport`                                                                                                          | —                                                                |
| `POST /v1/receipts`                                   | `{ fileName?, mimeType, contentBase64, transactionId?, accountId?, extracted? }`                         | `AttachReceiptResult`                                       | `entries.attachReceipt` (via `web`)                                                                                          | `app.attach_receipt`                                             |
| `POST /v1/cash-counts`                                | `RecordCashCountInput`                                                                                   | `CashCountResult`                                           | = MCP `record_cash_count`                                                                                                    | `app.record_cash_count`                                          |
| `GET /v1/people`                                      | —                                                                                                        | `{ people: PersonBalance[] }`                               | = MCP `get_people_balances`                                                                                                  | —                                                                |
| `POST /v1/people/settle`                              | `SettlePersonInput`                                                                                      | `TransactionDetail`                                         | = MCP `settle_person`                                                                                                        | `app.settle_person`                                              |
| `GET /v1/plan`                                        | —                                                                                                        | `PlanScreen`                                                | `getPlan`, `getSafeToSpend`, `getGoals`, `getHoldings`                                                                       | —                                                                |
| `POST /v1/plan`                                       | `SetPlanInput`                                                                                           | `PlanView`                                                  | = MCP `set_plan`                                                                                                             | `app.set_plan`                                                   |
| `GET /v1/spending`                                    | query = `SpendingQuery`                                                                                  | `SpendingReport`                                            | = MCP `get_spending`                                                                                                         | —                                                                |
| `GET /v1/devices`                                     | —                                                                                                        | `{ devices: DeviceView[] }`                                 | `access.listDevices`                                                                                                         | —                                                                |
| `POST /v1/devices`                                    | `{ name }` (1-60 chars)                                                                                  | `CreatedDevice`                                             | `access.createDevice`                                                                                                        | `app.create_device`                                              |
| `DELETE /v1/devices/:id`                              | —                                                                                                        | `204`                                                       | `access.revokeDevice`                                                                                                        | `app.revoke_device`                                              |
| `POST /v1/push-tokens`                                | `PushTokenInput`                                                                                         | `204`                                                       | new: `nett.apns_tokens` upsert                                                                                               | `app.register_push`                                              |
| `GET /v1/imports`                                     | `?limit` (default 20, max 100; the use-case returns at most 50)                                          | `ImportStatusView`                                          | = MCP `get_import_status`                                                                                                    | —                                                                |
| `GET /v1/agents`                                      | —                                                                                                        | `{ tokens: AgentTokenView[], grants: OAuthGrantView[] }`    | `listAgentTokens`, `listOAuthGrants`                                                                                         | —                                                                |
| `POST /v1/agent-tokens`                               | `{ name, scope, expiresInDays? }`                                                                        | `CreatedSecret<AgentTokenView>`                             | `access.createAgentToken`                                                                                                    | `app.create_agent_token`                                         |
| `DELETE /v1/agent-tokens/:id`                         | —                                                                                                        | `204`                                                       | `access.revokeAgentToken`                                                                                                    | `app.revoke_agent_token`                                         |
| `DELETE /v1/oauth-grants/:id`                         | —                                                                                                        | `204`                                                       | `access.revokeOAuthGrant`                                                                                                    | `app.revoke_grant`                                               |
| `GET /v1/audit`                                       | `?limit&before=<audit id>`                                                                               | `{ entries: AuditEntryView[] }`                             | `access.listAudit`                                                                                                           | —                                                                |
| `PATCH /v1/accounts/:id`                              | `Partial<{ name, icon, isSpendable, numberMasked, bankCode }>`                                           | `AccountSummary`                                            | `accounts.updateAccount`                                                                                                     | `app.update_account`                                             |
| `POST /v1/accounts/:id/archive`                       | —                                                                                                        | `204`                                                       | `accounts.archiveAccount`                                                                                                    | `app.archive_account`                                            |
| `POST /v1/accounts/:id/aliases`                       | `{ kind, value }`                                                                                        | `204`                                                       | `accounts.addAlias`                                                                                                          | `app.add_alias`                                                  |
| `POST /v1/transactions/:id/void`                      | `{ reason }`                                                                                             | `204`                                                       | `entries.voidTransaction` (if implemented)                                                                                   | `app.void_transaction`                                           |
| `GET /v1/transactions/:id/refile-preview?categoryId=` | query `categoryId`                                                                                       | `{ rule, alsoFiledTransactionIds }` (nothing written)       | `entries.editTransaction` + `ruleFromAnswer` derivation, read-only (`refile.ts`)                                             | (read)                                                           |
| `POST /v1/transactions/:id/refile`                    | `{ categoryId }`                                                                                         | `{ transaction, rule, alsoFiledTransactionIds }`            | `entries.editTransaction` with `saveAsRule` + `ruleFromAnswer` (`refile.ts`; to move into `@nett/server` for the web, B-009) | `app.refile_transaction`                                         |
| `POST /v1/questions/:id/dismiss`                      | —                                                                                                        | `204`                                                       | `review.dismissQuestion` (if implemented)                                                                                    | `app.dismiss_question`                                           |
| `DELETE /v1/push-tokens/:token`                       | —                                                                                                        | `204`                                                       | delete own row                                                                                                               | `app.unregister_push`                                            |
| `GET /v1/workspace`                                   | —                                                                                                        | `WorkspaceView` (API.md "Start over")                       | `access.getProfile`, `workspace.countStartOverThings`, `startOverCountText`                                                  | —                                                                |
| `POST /v1/workspace/reset`                            | `{ trackFrom, confirmation }` (the web's typed phrase)                                                   | `ResetWorkspaceResult`                                      | `workspace.resetWorkspace` (3 an hour); then `removeOwnerObjects` after the commit                                           | `app.reset_workspace` (+ the reset's `workspace.reset`)          |
| `GET /v1/account/deletion`                            | —                                                                                                        | `AccountDeletionView` (API.md "Delete account")             | `access.getProfile`, `accountDeletion.accountDeletionList`                                                                   | —                                                                |
| `POST /v1/account/delete`                             | `{ confirmation }` (the web's typed phrase)                                                              | `DeleteAccountAnswer` (`deleted`, `stopped`, `unconfirmed`) | `accountDeletion.deleteAccount` (D-107), outside the handler's transaction (B-012)                                           | the deletion's own `account.delete` (+ `account.delete_stopped`) |
| `POST /v1/demo/session`                               | no token, no body                                                                                        | `DemoSession` (API.md "Explore the demo")                   | `demoSignIn` (platform/demo-auth.ts, the web's), a `public` route (B-013)                                                    | the sign-in's own `app.demo_sign_in`                             |

Files: decoded size <= 5,250,000 bytes (as MCP). Statement mime from the extension when absent
(`guessStatementMime`). Receipts: `image/jpeg`, `image/png`, `image/heic`; the app re-encodes to JPEG
<= 2 MB.

### 4.3 App-only shapes

```ts
interface HomeView {
  safeToSpend: SafeToSpend;
  accounts: AccountSummary[]; // getBalances: the app splits Everyday / Savings & investments
  holdings: HoldingView[]; // goals.getHoldings: investment places shown at their value (D-038)
  queue: ReviewQueue; // getReviewQueue({ limit: queueLimit })
  cycleSpending: SpendingReport | null; // getSpending({ groupBy: 'category' }) for the current cycle
  profile: { displayName: string | null; baseCurrency: string; timeZone: string; isDemo: boolean };
}
interface AccountsView {
  // MCP get_balances, plus systemRole on the named lists (app only; the MCP tool is unchanged)
  accounts: AccountSummary[];
  categories: NamedPlace[];
  incomeSources: NamedPlace[];
  people: NamedPlace[];
}
interface NamedPlace {
  id: string;
  name: string;
  // SystemRole (core/types.ts) or null for the owner's own. Pickers hide 'uncategorised',
  // 'unidentified' and 'cash_untracked', as the web does (apps/web/src/lib/data/picker.ts).
  systemRole: string | null;
}
interface AccountDetail {
  account: AccountSummary;
  recent: Page<TransactionListItem>;
}
interface InstitutionView {
  code: string;
  name: string;
  shortCode: string;
  kind: 'bank' | 'wallet';
  aliases: string[];
  logo: string | null; // file name; the app bundles the same files by code
  support?: 'sms_and_statements' | 'statements' | 'manual'; // retired 9 Dec 2026: the app ignores it
}
interface PlanScreen {
  plan: PlanView;
  safeToSpend: SafeToSpend;
  goals: GoalView[];
  holdings: HoldingView[];
}
interface CreatedDevice {
  item: DeviceView;
  token: string;
} // token shown to the app once
interface PushTokenInput {
  token: string; // APNs device token, hex, 64-200 chars
  environment: 'development' | 'production';
  deviceId?: string; // this phone's ingest device, for the Settings row
}
interface WorkspaceView {
  // GET /v1/workspace (docs/ios/API.md "Start over")
  deletes: { label: string; summary: string | null }[]; // workspace.startOverCountText: "1,204 transactions"
  keeps: { label: string }[]; // workspace.startOverList('kept'), labels only
  trackFrom: string | null;
  defaultTrackFrom: string; // the first of this month in the owner's zone
  today: string; // the owner's today
  phrase: string; // 'start over', matched by the shared rule (packages/core/src/typed-phrase.ts)
  isDemo: boolean;
}
interface AccountDeletionView {
  // GET /v1/account/deletion (docs/ios/API.md "Delete account")
  deletes: string[]; // accountDeletion.accountDeletionList(): everything, in the web's words
  phrase: string; // 'delete my account', matched by the shared rule (packages/core/src/typed-phrase.ts)
  isDemo: boolean;
}
type DeleteAccountAnswer = // POST /v1/account/delete, past the deletion's first step
  | { status: 'deleted'; filesLeft: boolean }
  | { status: 'stopped'; stoppedAt: 'files' | 'account'; title: string; message: string }
  | { status: 'unconfirmed'; title: string; message: string }; // the web's words, shown as sent
interface ResetWorkspaceInput {
  trackFrom: string; // YYYY-MM-DD, today or earlier in the owner's zone
  confirmation: string; // what was typed
}
```

### 4.4 Contract fixtures

`packages/app-api/fixtures/<name>.json` (owned by the API; the server is the source of truth), one
per endpoint call, generated from real handler responses with ids replaced by placeholders. Swift
tests read them from the repo at test time (path relative to `#filePath`), so there is one copy:

```json
{ "request": { "method": "POST", "path": "/v1/questions/<uuid>/answer", "query": {}, "body": { ... } },
  "response": { "status": 200, "body": { ... } } }
```

- **Swift** (`swift test`): the client builds exactly `request` for the matching call; `response.body`
  decodes into the model; error fixtures map to the right `APIError`.
- **TypeScript** (`packages/app-api/test/db/contract.test.ts`, `bun run test:db`): seeds a user,
  substitutes `<uuid>` placeholders with real ids, sends each `request` through the real handler and
  checks the real response has the same **shape** as `response.body` (same keys recursively, same
  JSON types, Money stays Money). Drift either side fails a test.

### 4.5 AI questions and memory (D-117, docs/ai.md)

The contract is the web side's (`packages/server/src/contracts-ai.ts`, docs/ai.md §10); the routes
arrive with its phase B, then the app API's wrappers and their fixtures. Until then NettKit has the
shapes and nothing calls them:

- **Models** (`Models/AIProposals.swift`, `Models/AIMemory.swift`): the question's pre-selection
  (`QuestionAIFields`), the proposal drafts, `ExplainResult`, Confirm and Undo answers, memory facts,
  the switch and consent. Every union decodes leniently (§9); docs/ai.md §10.3 names the five that
  may grow and what the app does with an unknown value. A draft kind, or a value inside a draft,
  this build does not know means no Confirm (`isConfirmable`): the app cannot show what it would
  write. `myShare` is optional (null when nothing goes to a category); weights are whole numbers.
- **Calls** (`NettAPI`): `explainQuestion`, `answerProposal` (both wait up to 45 s: the model's call
  inside the endpoint's bound, after the sign-in checks), `confirmProposal` and `undoProposal` (each
  sends `{ version }`: Confirm the version the preview showed, Undo the confirmed one),
  `rememberProposal`, `memory`, `updateMemoryFact`, `deleteMemoryFact`. `MockNettAPI` runs the whole
  flow for previews (a 50/50 split with the first person; `setAIUnavailable` for the fallback).
- **Errors** (docs/ai.md §10.2): `409 ai_unavailable { reason }` is `APIError.aiUnavailable` (the app
  keeps the words and offers the question's options; never a sign-out), and `409 conflict { refusal }`
  is `APIError.proposalRefused`; a conflict without a refusal stays `.conflict`.
- **Something else, in the person's words** (`ExplainModel`, `ExplainSection`): for a question about
  one payment (`categorize`, `transfer_or_spend`), the top of the Something else sheet. Work it out,
  "Working it out…" with Cancel, the preview in words (`ProposalLines`), Confirm with the preview's
  version (or a follow-up first), then the offer to remember. The words stay whenever the AI can't
  help, and the sheet's lists file it instead. While Confirm runs and once it may have written, the
  sheet can't be swiped away and its lists and Void are off (no second filing racing it); closing
  hands the result back once, and the questions screen reloads and offers Undo
  (`AnswerFeedback.Action.undoProposal`). A Confirm whose answer was lost (no connection, too slow,
  a server error: `APIError.mightHaveBeenApplied`, as Delete account) is "couldn't confirm": the
  sheet stays and Confirm again files it once; closing reads the list again. Preview amounts are
  `MoneyText`, spoken as money. Against `MockNettAPI` until the routes ship.
- **Question cards** (`QuestionCard.provenance`, `preselectedOptionId`, `proposal`; nil until the
  server sends them): the pre-selected option leads, with its source in words above it
  (`QuestionChoices.preselected`, `firstOptionId`, `provenanceLabel`; an unknown provenance, an option
  the card doesn't have, or "Something else" pre-selects nothing). A full swipe still files the best
  guess (`swipeAnswer`: `bestOptionId`, the owner's rule), whatever leads. A remembered split shows
  "From what Nett remembers" with "Use this", which opens Something else on its preview
  (`PickerTarget.remembered`, `ExplainModel(remembered:)`), confirmed like any proposal.
  `ExplainModel.source` is memory only while that proposal is on screen (a rewrite or a refusal
  turns it to words), and names the filing ("Filed from what Nett remembers"). A refused remembered
  split closes as `outOfDate`, and the screen reads the list again (`QuestionsModel.reloadQueue`).
  Single cards for now: a group card has no representative question to carry them yet.
- **The disclosure** (`Features/AI/AIDisclosure.swift`): core's `AI_DISCLOSURE`, ported, held to it
  through the fixture `apps/ios/scripts/export-ai-disclosure.ts` writes (CI checks it against core).
  Draft words until the owner approves them. The consent sent is its `version`.
- **Settings: AI and What Nett remembers** (`Features/Settings/AISettings.swift`,
  `MemorySettings.swift`; routes `.aiSettings`, `.memory`): shown once `/v1/me` sends the switch
  (`ProfileView.aiFields`; nil until the app API's wrapper adds them). `AISettingsModel`'s switch
  shows the person's setting (never on in the demo), so Off can always be sent; whether AI runs
  (on, the server's verdict `aiConsented`, not the demo) is said under it. "Agreed" is read from
  `aiConsented`, never from the build's own disclosure version (D-123); `aiDisclosureVersion` only
  says whether this build's text is current, and when it isn't the screen asks for an update and
  never offers Agree. The screen reads the profile again when it appears, and after a refused
  Agree, so it never shows a state the server has moved on from. Turning it on without agreement
  opens the disclosure, and "Agree and turn on" sends `aiEnabled` with `aiConsent { version }` in
  one `PATCH /v1/me`. Off sends `aiEnabled: false` alone. The demo can't change it. Memory lists
  facts newest first. `MemoryEditModel` edits the words (1-280) or clears the split (`split: null`),
  and Forget is idempotent. Against `MockNettAPI` until the wrapper ships.

## 5. Ingest from the phone (SMS capture)

- **Device token.** On the first sign-in on an install the app creates one device
  (`POST /v1/devices`, name = marketing model, e.g. `iPhone 14 Pro`, from the machine id) and keeps
  `{ deviceId, token, userId, name }` in the Keychain: service `com.arnoandco.nett.device`, account
  `ingest`, `AfterFirstUnlockThisDeviceOnly`, shared access group. Keychain items outlive an uninstall,
  so on launch: an item for the same user whose `deviceId` is still listed and not revoked is reused;
  one for another user, or revoked, is deleted and replaced. Never two devices per install. Settings
  shows it (name, last heard, texts saved) with "Stop saving texts" (revoke, confirmation dialog).
- **Save to Nett** (`SaveToNettIntent`, App Intent in the app target, `openAppWhenRun = false`):
  parameters `message: String` (required, "Message"), `sender: String?` ("Sender"). It runs
  `SMSFilter.decide(text)`; anything but `.send` returns without a request (result dialog "Not a bank
  alert, nothing sent" / "One-time code, nothing sent", no notification). `.send` -> `POST ingest`
  `{ text, sender, received_at }` with the device token; `received_at` = now in ISO 8601 with offset.
  Responses: 202 accepted / 200 duplicate / 202 dropped / 202 test -> success; 401 -> "This iPhone is
  no longer connected. Open Nett to reconnect."; 429 -> "Too many texts at once, try later". The
  intent never shows ledger data (the device token is write-only). It keeps the default
  authentication policy because the automation must run in the background, so Siri can run it on a
  locked iPhone too: anyone holding the phone could send a text-shaped string. That is accepted:
  the server's routing (D-048) still refuses anything that is not a bank alert, and nothing comes back.
- **Test it** (Settings -> Text capture, and the onboarding): runs the same intent code path with
  `SHORTCUT_TEST_ALERT` (packages/core/src/parsers/shortcut.ts); the server answers `202 test`, marks the
  device heard and stores nothing. The screen then shows "Connected" with the time.
- **AppShortcutsProvider:** phrases "Save to \(.applicationName)", "Send text to \(.applicationName)";
  short title "Save to Nett", SF Symbol `message.badge.filled.fill`.
- **The iOS 27 automation.** An automation is a shortcut whose first step is a trigger. The app ships
  `apps/ios/Shortcut/nett-automation.shortcut.plist` (unsigned source; the owner signs it): trigger
  "When I receive a message where Message contains ' '" then "Save to Nett" with Message = the
  trigger's Message content and Sender = its Sender. The in-app guide walks: Shortcuts -> Library ->
  Nett -> Edit -> the ">" on the first line -> Automation on, Confirm Before Run off, with SwiftUI-drawn
  illustrations of each screen.

### 5.1 On-device filter

`SMSFilter` runs the shipped shortcut's decision (`shortcutDecision`, D-047) with the exact
`shortcut/manifest.json` patterns through `NSRegularExpression` (ICU, as the Shortcut does):

1. `visible` = text with `patterns.invisible` removed; `checked` = `visible` with `patterns.footer` removed.
2. `patterns.otp` matches `visible` -> `.stopOTP`, unless `patterns.moneyAlert` matches `visible` and
   `patterns.codeLeft` does not match `checked`.
3. `patterns.alert` does not match `visible` -> `.stopNotAlert`. Otherwise `.send`.

`SMSPatterns.swift` is generated from `shortcut/manifest.json` by `apps/ios/scripts/export-fixtures.ts`.
Swift tests prove (a) the generated constants equal the manifest (read from the repo at test time),
and (b) the filter's decision equals `shortcutDecision` on the whole exported corpus
(`Fixtures/sms/corpus.json`: every fixture, scenario and generated text from
`packages/core/test/parsers/shortcut-corpus.ts`). The server's `isOtp` stays the backstop.

## 6. App Group and widgets

`group.com.arnoandco.nett` container:

| File                 | Writer       | Readers | Content                                                                           |
| -------------------- | ------------ | ------- | --------------------------------------------------------------------------------- |
| `snapshot-v1.json`   | app          | widgets | `WidgetSnapshot` (below); written after every Home load and on sign-out (deleted) |
| `pending-route.json` | widget/share | app     | `{ route: "cash-count"                                                            | "questions" | "import/<id>", at }` handed to the app |

```swift
struct WidgetSnapshot: Codable, Sendable, Equatable {
  var version: Int = 1
  var updatedAt: Date
  var safeToday: Money        // SafeToSpend.today
  var overBy: Money?
  var daysLeft: Int?          // cycle days left
  var provisional: Bool
  var openQuestions: Int      // groups + singles
  var cashLastCountedOn: String?
  var hasBasis: Bool = true   // false: no cycle and no known balance ("Add an account in Nett"); absent in older files = true
}
```

Widgets: **Safe to spend** (`systemSmall`, `systemMedium`, `accessoryRectangular`,
`accessoryInline`, `accessoryCircular`), amount `.privacySensitive()` (redacted on a locked screen),
"Updated <relative time>", stale state after 6 hours. **Count cash** is an interactive `Button(intent:
CountCashIntent())` in `systemMedium`; amounts use the app's `MoneyText` (in `apps/ios/Shared/`) with `.privacySensitive()`; `CountCashIntent` (in `apps/ios/Shared/`) opens the app on the
cash-count sheet (`openAppWhenRun = true`, sets the pending route). Widgets never call the network.

## 7. Share extension (statements)

Accepts `public.comma-separated-values-text`, `org.openxmlformats.spreadsheetml.sheet`,
`com.microsoft.excel.xls`, `public.plain-text` files (max 1). Reads the session from the shared
Keychain (refreshing through `SessionManager`); signed out -> "Open Nett and sign in first". Shows the
file name and an "Import statement" button (the outcome, per the trust rules), then the result
screen shared with the app (`ImportResultView`): "Reconciled to the cent" (green check, verified to
<date>, counts) or "Held: <difference> doesn't add up" with the held reason's message, the numbers,
and "Open in Nett". The app also imports through `.fileImporter` (Add -> Import statement) and
`onOpenURL` for files opened in Nett from Files or Mail (`CFBundleDocumentTypes` for the same types,
`LSSupportsOpeningDocumentsInPlace = NO`).

## 8. Push notifications (prepared, off)

- **App:** asks for permission only from Settings -> Notifications ("Allow notifications" button, never
  on launch). On a token, `POST /v1/push-tokens`; on sign-out, `DELETE`. Payload handling: tap
  opens `userInfo.url` when it is an in-app path (`/questions?q=<id>`, `/timeline?t=<id>`).
- **Server:** `nett.apns_tokens` uses owner RLS and binds registrations to live sign-ins. The
  server's sandbox HTTP/2 dispatcher can send one requested test to one opted-in development
  binding. Routine outbox dispatch continues to deliver web push. The sender setup and canary
  gates are in [Push to the iPhone app](PUSH.md).
- Threshold: Settings edits `profiles.push_threshold_major` (`PATCH /v1/me`).

## 9. NettKit public interface (pinned)

```swift
public protocol NettAPI: Sendable {
  func home(queueLimit: Int?) async throws -> HomeView
  func me() async throws -> ProfileView
  func updateMe(_ patch: ProfilePatch) async throws -> ProfileView
  func accounts() async throws -> AccountsView
  func account(id: String) async throws -> AccountDetail
  func createAccount(_ input: CreateAccountInput) async throws -> AccountSummary
  func institutions() async throws -> [InstitutionView]
  func transactions(_ filter: TransactionFilter) async throws -> Page<TransactionListItem>
  func transaction(id: String) async throws -> TransactionDetail
  func addTransaction(_ input: AddTransactionInput) async throws -> TransactionDetail
  func editTransaction(id: String, _ input: EditTransactionInput) async throws -> TransactionDetail
  func reviewQueue(limit: Int?) async throws -> ReviewQueue
  func answerQuestion(id: String, _ answer: QuestionAnswer) async throws -> AnswerQuestionResult
  func answerGroup(_ input: AnswerGroupInput) async throws -> AnswerGroupResult
  func rules() async throws -> [RuleView]
  func undoRule(id: String) async throws -> UndoRuleResult
  func refilePreview(id: String, categoryId: String) async throws -> RefilePreview
  func refile(id: String, categoryId: String) async throws -> RefileResult
  func importStatement(_ input: StatementUpload) async throws -> ImportResult
  func importResult(id: String) async throws -> ImportResult
  func attachReceipt(_ input: ReceiptUpload) async throws -> AttachReceiptResult
  func recordCashCount(_ input: RecordCashCountInput) async throws -> CashCountResult
  func people() async throws -> [PersonBalance]
  func settlePerson(_ input: SettlePersonInput) async throws -> TransactionDetail
  func plan() async throws -> PlanScreen
  func setPlan(_ input: SetPlanInput) async throws -> PlanView
  func spending(_ query: SpendingQuery) async throws -> SpendingReport
  func devices() async throws -> [DeviceView]
  func createDevice(name: String) async throws -> CreatedDevice
  func revokeDevice(id: String) async throws
  func registerPushToken(_ input: PushTokenInput) async throws
  func unregisterPushToken(_ token: String) async throws
  // Full parity additions (owner, 4 Dec)
  func imports(limit: Int?) async throws -> ImportStatusView
  func agents() async throws -> AgentsView
  func createAgentToken(_ input: CreateAgentTokenInput) async throws -> CreatedSecret<AgentTokenView>
  func revokeAgentToken(id: String) async throws
  func revokeOAuthGrant(id: String) async throws
  func audit(limit: Int?, before: Int64?) async throws -> [AuditEntryView]
  func updateAccount(id: String, _ input: UpdateAccountInput) async throws -> AccountSummary
  func archiveAccount(id: String) async throws
  func addAlias(accountId: String, _ alias: AccountAliasInput) async throws
  func voidTransaction(id: String, reason: String) async throws
  func dismissQuestion(id: String) async throws
  // Follow-up (app-api f469569): one open question by id, for `?q=` links to any group member
  func question(id: String) async throws -> QuestionCard
  // Start over natively (owner, D9): what it deletes and keeps, then the web's reset
  func workspace() async throws -> WorkspaceView
  func resetWorkspace(_ input: ResetWorkspaceInput) async throws -> ResetWorkspaceResult
  // Delete account natively (D-107): what it removes, then the web's deletion (waits up to 120 s;
  // anything but a 4xx or an answer throws DeleteAccountUnconfirmed: "couldn't confirm")
  func accountDeletion() async throws -> AccountDeletionView
  func deleteAccount(_ input: DeleteAccountInput) async throws -> DeleteAccountAnswer
}

public enum APIError: Error, Equatable, Sendable {
  case unauthorized, notFound(String), invalidInput(String), permissionDenied(String),
       conflict(String), unsupported(String), payloadTooLarge(String),
       rateLimited(retryAfter: Int?), server(String), offline, decoding(String)
}
```

Models mirror `contracts.ts` and `contracts-groups.ts` field for field (`Codable`, `Sendable`,
`Hashable`, `Identifiable` where there is an `id`). String unions become `enum ...: String, Codable`
with an `unknown` fallback case that decodes any new value (additive server changes must not break
old apps). `RuleAction`, `OptionAction`, `QuestionAnswer`, `SetPlanInput`, `HeldReason`, `EvidenceView`
are enums with associated values and hand-written coding keyed on `type` / `kind` / `section`.
`Money` is `{ minor: Int64, currency: String }` (`formatted` decoded and ignored). No `Double` anywhere
near money; `AmountInput` turns keypad digits into minor units with integer maths only.

**Composition (pinned):** `NettConfig.fromBundle()` parses the Info.plist keys; `AppServices.live(config:)`
builds every service (GoTrue client, `SessionManager`, `SignInService`, `LiveNettAPI(baseURL:transport:tokens:client:)`
with `SessionManager` as `AccessTokenProviding`, `IngestGate`, `DeviceTokenStore`, `DeviceRegistrar`, App Group URL);
`AppServices.preview(api:)` does the same over `MockNettAPI` and in-memory stores. Views get services from there.

`MockNettAPI` implements `NettAPI` over `SampleData` (synthetic merchants and names only, like
`docs/bank-formats.md`) with latency and failure injection; previews and UI tests use it.

## 10. The app (full parity, first TestFlight build)

Decided by the owner (4 Dec): navigation, scope (everything), Face ID lock as a choice, widgets,
palette. Screen-level details below that he has not decided are recommendations; builders implement
them and list each one as **proposed** in `DECISIONS-FOR-OWNER.md` (section "Proposed in the build").

### 10.1 Navigation (owner's decision: the web's phone navigation, natively)

Mirrors `apps/web/src/lib/nav.ts` (`TAB_START`, `TAB_END`, `MORE_ITEMS`), with Add moved out of the
tab bar (owner, UI3, 4 Dec): **one pill with four tabs**, **Home** (`house`), **Timeline**
(`list.bullet.rectangle`), **Questions** (`questionmark.bubble`, badge = groups + singles, counted
like the web), **More** (`ellipsis.circle`), and **a separate circular +** to its right on the same
vertical centre with a visible gap (icon only, accessible name "Add"). The + is a button, not a tab: it
opens the Add sheet (`router.showAdd()`), is never selected, and closing the sheet leaves the tab
that was showing. The tabs are `Router.Tab` (NettKit `App/Navigation/Router.swift`, with `AppRoute`;
exactly four cases); each is a `NavigationStack` in a system `TabView` whose own tab bar is hidden
(`.toolbarVisibility(.hidden, for: .tabBar)` on every stack, root and pushed screen).

The pill is the system's tab bar (`UITabBar` in the app's `MainTabBar`), so its glass, its
selection, the Liquid Glass bubble that lifts under a finger and follows it across the tabs, the
badge and the accessibility are the system's own (owner, 9 Dec;
[D-128](../DECISIONS.md#d-128-the-iphone-tab-bar-is-the-system-control-placed-by-its-glass-and-floats-over-the-screens)).
The system draws that glass inside the bar's frame, not on it: on an iPhone 14 Pro, 21 pt in from
each side with 21 pt of empty bar under it. `TabPillHost` therefore measures where the bar drew
its glass and gives the bar the frame that puts the glass exactly on the pill's slot
(`MainTabBarLayout.systemBarFrame`). Only the glass takes touches. The pill takes all the width
that the 16 pt margins, the 12 pt gap and Add leave. Add is a glass button of the glass's measured
height (62 pt), so the two share a centre line and both edges.

The bar floats over the tab view (an overlay at the bottom), a set distance above the screen's
edge: 10 pt into the Home indicator's inset, never closer than 12 pt. Every root and pushed screen
runs to the bottom edge and scrolls under the bar, and adds `MainTabBarLayout.scrollClearance` to
its bottom safe area so its last row scrolls 8 pt clear of the bar. The Undo toast rises by the
same amount. Sheets keep their own safe areas. While the keyboard is visible the bar steps aside
and the screens give its space back.

Keep the area around the bar clear of any added blur, fade, gradient, scrim, tint or background
(owner, 9 Dec). Each screen hides its bottom scroll-edge effect. The only material is the glass
of the pill and the Add circle,
[D-126](../DECISIONS.md#d-126-the-floating-iphone-navigation-has-no-backdrop). The Add sheet offers
what the web's add sheet offers (read the web component): spend, money in, cash count,
receipt photo, import statement. **More** is a native `List` in web order: Import, Spending, People,
Plan, Rules, Settings (SF Symbols), each pushing its screen. Accounts have no tab, as on the web:
Home's account rows open Account detail, and Settings → Accounts adds and edits them. Onboarding
(web `/onboarding`) runs after the first sign-in while the profile's onboarding is not dismissed.
Before its steps, someone new to the lock on this iPhone is asked once, "Lock Nett with Face ID?"
(owner, D2 refined, 4 Dec: `AppLockOfferScreen`, `AppGateModel.answerLockOffer`): Enable Face ID
(Face ID is asked only then; on only after a success) or Not now; anything else leaves it off and
setup carries on. With the steps already done it shows alone, then the tabs. Not in the demo, and
not on an iPhone without Face ID, Touch ID or Optic ID set up.
Deep links: `nett://open/questions?q=<id>`, `nett://open/timeline?t=<id>`, `nett://open/cash-count`,
`nett://open/import/<id>`, `nett://open/setup/text-capture`. Home Screen quick actions (owner, B2):
**Add a spend** (`AppRoute.addSpend`: the Add sheet opened on the Spend form; no URL opens it) and
**Count cash**, typed `<bundle id>.add-spend` / `.count-cash` in `Nett-Info.plist`, received by
`QuickActionSceneDelegate` (cold and warm launch) and gated like deep links (`LinkGate`: kept while
signed out, in setup, locked or under the splash). Launch: a `UILaunchScreen` (page colour,
`LaunchMark`), then the in-app splash (`SplashModel`), then the lock. The lock (`AppLockModel`) is
per person: off for someone new (D2 refined), each person's choice kept under their id. At launch it
covers as the person Nett last opened for chose, and asks only once the gate has said who is signed
in (`userDidChange`). The first launch of this build keeps the earlier one-choice-per-iPhone lock
(on by default, nothing stored) for its owner, written as their choice (`AppLockMigration`): an
update never unlocks anyone.

### 10.2 Screens

- **Sign in (proposed layout, one screen before and after the cutover):** wordmark, one line of
  purpose, the email field, "Email me a sign-in link" (`PrimaryButton`), "or", "Sign in with a
  passkey" (bordered, with its hint; AutoFill on the email field too). "Check your email": "Link
  sent to <email>" and what to do with the link, "Open Mail" (`PrimaryButton`), then the code as
  the secondary path ("Or type the 6-digit code if your email shows one", the field "Code", "Sign
  in" bordered once six digits are in), "Send the link again" after a 60 s countdown, "Use a
  different email". Errors in words (rate limits per D-046 wording). At the foot, the web's help and
  legal links (Help and support, Privacy, Terms; `LegalLinks`, held to core's `LEGAL_LINKS`, which
  the web uses too, through `apps/ios/scripts/export-legal-links.ts`), opening in Safari; the
  "deleted" screen shows them too.
- **Home:** the greeting as the page's heading in the large title's style (NettKit
  `GreetingHeading`; owner, UI4: never truncated, it wraps with the name moving to the next line;
  the bar shows no title); hero card "Safe to spend today" (`.largeTitle`, monospaced digits),
  subline "Rs 18,400 left this cycle · 12 days" (whole rupees, D-039) or the provisional explanation;
  over budget shows "Over by Rs …" in `Color.palette.warning` (amber; owner, 4 Dec) text (not a tinted surface). Sections: **Everyday**
  (bank, card, cash, wallet), **Savings & investments**, each row = logo, name, balance, freshness
  ("Verified to 28 Nov", "Counted 3 days ago", amber after 7 days, D-040); balance unknown shows
  movement with "SMS movement since …". **Questions** card stack (top group first, "File 12 as
  Groceries" buttons). **This cycle** (spent, remaining, top categories with caps). `.refreshable`.
- **Questions:** "Teach Nett: 3 of 9 merchants" header with `ProgressView(value:)`; groups as cards
  ("SAMPLE CAFE · 12 times · Rs 14,200 · Sep–Nov", options as buttons naming the outcome, best guess
  first, prominent); singles in a "One at a time" section. Swipe: leading = best guess, trailing =
  "Something else" (sheet with category/person/transfer pickers). Context menu: every option, "View
  transactions". Answer -> success haptic, row animates out, `UndoSnackbar` "Filed 12 as Groceries ·
  Saved as a rule · Undo" (Undo = `undoRule`, 8 s).
- **Timeline:** `List` with sections by purchase day ("Today", "Yesterday", "Mon 1 Dec"), `.searchable`
  (merchant/description), toolbar `Menu` filters (account `Picker`, state: All/Estimated/Confirmed/
  Needs review, kind). Row: merchant/description, counterpart label, amount (money out "−Rs 850.00" in primary
  text, never red; money in "+Rs …" in `Color.palette.moneyIn`), state glyph (estimated = `clock.badge.questionmark`). Infinite scroll by cursor. Tap -> detail sheet (full height, like every sheet: UI6):
  header amount, state with plain explanation, evidence cards (SMS text in a message bubble, statement
  row as a key-value table, receipt photo `AsyncImage` from the signed URL), ledger lines table (place,
  amount, cleared state), links, rule ("Filed by rule … · Undo"), "Change category" (edit).
- **Accounts:** grouped `List` by kind; row -> **Account detail** (balance, verification, aliases,
  recent transactions, "Import statement"); "Add account" sheet: kind `Picker`, **bank picker**
  (`.searchable` list, rows "logo, full name" with VoiceOver label "<name>"; search still matches
  the short code and aliases; no codes or support levels shown, 9 Dec 2026), name, currency, card last 4 / account suffix aliases, optional starting
  balance (keypad). **Cash count** sheet: numeric keypad (`AmountKeypad`), expected vs counted live,
  "Record Rs 4,500.00 counted" (outcome-named), result with the gap explained.
- **Add:** Spend / Money in form (amount keypad, description, place `Picker` defaulting to Cash,
  category `Picker`, date, person/split optional) -> "Add Rs 850.00 spend"; **Receipt** with
  `PhotosPicker` or camera (`UIImagePickerController` wrapper), preview, optional total/merchant,
  "Attach receipt"; **Import statement** via `.fileImporter` -> result screen.
- **People:** list with "owes you" / "you owe", detail with settle sheet ("Record Rs 2,000 from Ama").
- **Plan:** payday split (savings mode, value, from/to), reserved, caps (per category, progress), goals
  (progress, projected date sentence), holdings (value, gain, stale price), each editable in a `Form`.
- **Rules:** list with summary, hit count, last hit; swipe "Undo rule" with a confirmation that states
  how many payments go back to Questions; undone rules in a separate section.
- **Settings:** Account (email, passkeys list with add/rename/delete), **Text capture** (this iPhone's
  device row, Test it, set up the automation guide), Face ID lock toggle, Notifications (permission
  button, threshold `Stepper`/field), **Tracking from** (row "1 Nov", or "Everything" with no day;
  its screen has the web's line "Nett starts counting from 1 Nov", a date picker of any day up to
  today in the owner's time zone and "Count from 1 Nov", `PATCH /v1/me` `trackFrom`; setup's first
  step shows the same card, and its Continue saves the first of this month when no day is set, as
  the web's), Rules, **Start over** (native, D9: the server's Deletes and Keeps lists, with what
  each deleted line holds under it in the server's words, "1,204 transactions", the first
  day Nett counts afterwards, then a confirmation sheet "Start over?" that states
  the consequence, asks for the web's typed phrase "start over" and names the outcome, "Delete
  everything and start over"; never a one-tap action. Afterwards the shell clears the router, Undo
  offers, the Questions model and the widget snapshot, forgets this iPhone's setup progress, reads
  the profile again and opens setup, as the web goes to /onboarding; the session, the device token,
  the lock and push stay), **Delete account** (native, D-107: the server's list of everything that
  goes, the web's note on what else happens and Start over as the gentler choice, the privacy page's
  deletion section, then a confirmation sheet "Delete your Nett account?" that asks for the web's
  typed phrase "delete my account" and names the outcome, "Delete my account for good". A deletion
  that stopped, could not be confirmed or got no answer says so in the web's words and the button
  reads "Try again"; the request may take up to 120 s and asks iOS for background time), Sign out
  (destructive confirmation), About (version, build, then Help and support, Privacy and Terms,
  each opening in Safari, as the web's Settings ends with them).

### 10.3 Design rules

- System components first (`List`, `Form`, `Picker`, `Menu`, `.nettSheet` at full height,
  `.confirmationDialog`, `.swipeActions`, `.contextMenu`, `.searchable`, `ShareLink`, `PhotosPicker`).
  No custom fonts, no custom backgrounds, no hard-coded colours except the accent.
- Colours come only from semantic colour sets in the asset catalog (`Palette/*` + `AccentColor`),
  read through `Shared/Palette.swift`. **Dark ("Deep forest", owner's choice):** Page `#070C0A`,
  Card `#0E1512`, Raised `#141D19`, Border `#1E2923`, TextPrimary `#E8EFEA`, TextMuted `#A9B6AE`,
  Accent `#86E3A8`, OnAccent `#06130C` (text on mint). **Light: system** (grouped backgrounds,
  label colours). Light-mode accent `#187A42` (owner, C2), white on it (5.4:1); `onAccent` resolves per appearance. No colour literals in
  views. The accent is the tint, never a tinted surface.
- The owner's trust rules (his words, from the web): the label says the outcome; anything that writes
  shows a preview or offers Undo for at least 8 s; anything irreversible needs a confirmation sheet
  stating the consequence with destructive styling; one primary button per screen; pressed, loading
  and done states; nothing fires on load or on one ambiguous tap; links and row actions look tappable
  (chevron or accent). `docs/ios/ACTIONS.md` lists every action in the app with its label, preview or
  Undo, and confirmation, like the web's `docs/ACTIONS.md`.
- **Sheets (owner rule UI6, 4 Dec):** every app-owned sheet opens at the full available height,
  every time, reopened and nested, through one presenter (`.nettSheet`, NettKit `SheetPolicy`: the
  large detent only). It stays the normal rounded sheet with Close or Cancel and swipe to dismiss.
  Content taller than the sheet scrolls; a fixed primary button sits in `.safeAreaInset(edge:
  .bottom)` of the scrolling content, so it never covers a field and rides above the keyboard.
- Every amount: `MoneyText(money)` -> `Text(formatted).monospacedDigit()`, accessibility label spoken
  in words ("minus 850 rupees").
- Dynamic Type everywhere (no fixed font sizes; `@ScaledMetric` for icon sizes), VoiceOver labels and
  values on every custom row, `accessibilityAction`s mirroring swipe actions, Reduce Motion honoured.
- Trust: every button names its outcome; reversible writes -> `UndoSnackbar`; irreversible ->
  `.confirmationDialog` / sheet stating the consequence with `role: .destructive`; nothing fires on
  load; `.sensoryFeedback(.success, ...)` on success; a button's loading = `WorkingLabel` +
  `.buttonWork(_:)` (same size in every state); a screen's loading = `ProgressView` or
  `.redacted(reason: .placeholder)` over sample rows.

**Control proportions.** `ControlSpacing` rounds a progression around 8 pt using φ (about 1.618)
to 3, 5, 8, 13 and 21 pt. Primary actions use 13 pt vertical and 21 pt horizontal insets and
system headline type. Secondary actions use 8 and 13 pt insets, a system subheadline, and the
existing card surface and border. Destructive secondary labels, symbols and spinners use the
palette's danger colour. Pressing an action strengthens its outline while keeping the label and
surface colours.
Both keep a 44 pt minimum tap target and grow for wrapping text. `WorkingLabel` reserves its
icon slot and text frame while working or done. Its symbol and text share a baseline and an
8 pt gap. Passive `StatusTag` labels use system caption type, 5 and 8 pt insets and a small
rounded rectangle. Interactive filters use the secondary action style. Navigation and system
controls keep their native typography and interaction.

**Looking at a screen on a phone.** In a Debug launch, pass `--nett-tab-preview` to open the
real tab hierarchy against synthetic local data (in-memory stores: the signed-in account and its
data are not touched). Add `--nett-preview-open <name>` to open on a screen (`PreviewRoute.names`:
`questions`, `more`, `settings`, `plan`, …). A phone cannot be tapped from the Mac, so this is how
a changed screen is captured on a device before it is called done:
`xcrun devicectl device process launch --device <id> --terminate-existing com.arnoandco.nett
--nett-tab-preview --nett-preview-open settings`, then `xcrun devicectl device capture screenshot`.
Render tests measure what SwiftUI draws off-screen. Liquid Glass, list chrome and safe areas only
exist on a device.

**Tab bar checks by hand** (the gestures need a finger). Tap a tab. Start on the selected tab and
drag across two neighbours without lifting: the system's glass bubble lifts, follows the touch
and settles on the tab under it on release. Repeat in the opposite direction and with Reduce Motion on. Tap the
selected tab from a detail view and confirm that it returns to the root. Return to a previously
scrolled or pushed tab, open and dismiss Add, and open a Timeline or Questions deep link. Check
the Questions badge, the keyboard (the bar steps aside), compact and Home-button safe areas,
VoiceOver's tab announcements and Add's button announcement, in light and dark and at an
accessibility text size.

## 11. Web additions (the web thread owns them)

- **The web thread owns `.well-known/apple-app-site-association` on both hosts** (`nettledger.com`
  and `nett-ledger.vercel.app`) from 4 Dec 2026: the file, the proxy exemption and the
  `Content-Type: application/json` header. The app needs, on each host:
  ```json
  {
    "applinks": {
      "details": [
        {
          "appIDs": ["FMS4W53T57.com.arnoandco.nett"],
          "components": [
            {
              "/": "/auth/confirm",
              "?": { "token_hash": "?*", "via": "app" },
              "comment": "email sign-in asked for in the iPhone app"
            }
          ]
        }
      ]
    },
    "webcredentials": { "apps": ["FMS4W53T57.com.arnoandco.nett"] }
  }
  ```
  The path is `NETT_SIGN_IN_LINK_PATH` and the `via` value `NETT_SIGN_IN_LINK_VIA`; the hosts are the
  app's associated domains (§1). The component claims the path **only with `token_hash` and
  `via=app`**, so a sign-in the person asked for on the web (no `via`) stays on the web; the app
  refuses such a link in words if it ever gets one. Apple's CDN must serve the file for a host
  before links to it open the app. (The file in the repo today still claims `/auth/app/*`, never
  used; the web thread replaces it.)
- **The branded templates** (web thread, with Resend): the 6-digit code (`{{ .Token }}`) and the
  link `https://<host>/auth/confirm?token_hash={{ .TokenHash }}&type=email`, with `&via=app` added
  only when `{{ .RedirectTo }}` is exactly `nett://auth/callback`. `{{ .TokenHash }}` goes in as
  GoTrue gives it (`pkce_…` for the app's requests). The same for the magic-link and the
  confirmation (first sign-in) templates.
- `/auth/confirm` on the web (the email's link when the app is not installed, opened on a computer,
  or asked for on the web) is the web thread's; it verifies the same token hash.

## 12. Testing

- `cd apps/ios/NettKit && swift test` (macOS, no simulator): models against fixtures, money vectors
  exported from `formatMoney`, `AmountInput`, request building per endpoint, error mapping, PKCE
  (RFC 7636 vector), GoTrue JSON, passkey JSON (base64url), session refresh races, Keychain store
  (in-memory backend + a real-Keychain test skipped only where the Keychain is unavailable), SMS
  filter vs corpus + manifest sync, snapshot store, device naming, every view model (with
  `MockNettAPI`). Target: well over 100 meaningful tests. Same hygiene as the TS suite: no shared
  mutable state, any order.
- `packages/app-api/test/unit` (`bun run test`) and `packages/app-api/test/db` (`bun run test:db`,
  isolated Postgres via `scripts/test-db.sh <port>`): auth (refused token kinds), routing, limits,
  every endpoint, RLS isolation between two users, contract fixtures (§4.4).
- `xcodebuild -project apps/ios/Nett.xcodeproj -scheme Nett -destination 'generic/platform=iOS'
  -derivedDataPath apps/ios/build/DerivedData CODE_SIGNING_ALLOWED=NO COMPILER_INDEX_STORE_ENABLE=NO
  build` with zero warnings.
- CI: `.github/workflows/ios.yml` on `xcode-27` (Xcode 27.2): `swift test` + the unsigned build
  (+ fixture export `--check`).

## 13. Disk discipline (this Mac has ~20 GB free)

DerivedData only under `apps/ios/build/` (gitignored), index store off, deleted after each session
of work. Check `df -h /` before every `xcodebuild`; below 15 GB free, stop and report.

## 14. Out of scope tonight

Signing, provisioning, App Store Connect, simulator runtimes, deploying the function or migrations,
merging. SwiftUI screenshots.

## 15. Builders (tonight)

| Builder                                                                                                    | Owns                                                                                                                                                                                                                                                                                                       |
| ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| backend                                                                                                    | `packages/app-api/**` (incl. `fixtures/`), `supabase/functions/app/**`, new `supabase/migrations/*_app_*.sql`, one-line additions to root `package.json` scripts, `vitest.config.ts` projects, `scripts/bundle-functions.sh`, `supabase/config.jsonc` functions block; the AASA file and the web PR of §11 |
| foundation                                                                                                 | `apps/ios/Nett.xcodeproj`, `Config/`, target skeletons, `Resources/` (icon, accent), `NettKit/Package.swift`, `Models/`, `Money/`, `API/NettAPI.swift` + `APIError`, `Mock/`, fixtures for models and money                                                                                                |
| kit                                                                                                        | `API/LiveNettAPI*` (live client, endpoints), `Networking/`, `Auth/`, `Storage/`, `SMS/`, `Ingest/`, `Device/`, `scripts/export-fixtures.ts`, Swift contract tests over `packages/app-api/fixtures`                                                                                                         |
| live-api                                                                                                   | `API/LiveNettAPI*`, Swift contract tests over `packages/app-api/fixtures`                                                                                                                                                                                                                                  |
| shell                                                                                                      | `Nett/App/` (root, tabs, More, deep links, app lock), `Components/`, `Features/{SignIn,Onboarding,Settings,Capture}`, `Nett/Intents/`, `Shortcut/`, push client                                                                                                                                            |
| ui-today                                                                                                   | `Features/{Home,Questions}`, `NettWidgets/` (Safe to spend + snapshot writer)                                                                                                                                                                                                                              |
| ui-money                                                                                                   | `Features/{Timeline,Add,Import}`, `NettShare/`                                                                                                                                                                                                                                                             |
| ui-places                                                                                                  | `Features/{Accounts,People,Plan,Spending,Rules}`                                                                                                                                                                                                                                                           |
| (each ui builder also owns `NettKit/Sources/NettKit/Features/<its features>/` view models and their tests) |                                                                                                                                                                                                                                                                                                            |

## 16. iOS decisions

- **I-001 No supabase-swift.** GoTrue is ~10 HTTP calls; a hand-written client keeps the dependency
  count at zero and the PKCE/passkey JSON under our tests.
- **I-002 Bundle ids `com.arnoandco.nett*`.** Chosen in the Arno & Co. LLC team (FMS4W53T57) as the
  owner asked; the App Group and Keychain group follow it.
- **I-003 Email link = PKCE + `nett://` today.** Templates cannot change on the free tier (D-046),
  so the link cannot point at our domain; a custom-scheme redirect is reliable and PKCE makes an
  intercepted code useless. (Still today's link; I-012 keeps it handled in every build.)
- **I-004 The app API reuses MCP's schemas and handlers.** Same validation, same use-cases, same
  numbers as the agent sees; reads are not audited (like the web), writes are (`app.*`).
- **I-005 Actor type `web` for the app.** Adding an actor type would change `core/types.ts` and a DB
  check (main thread). The audit label `Nett for iPhone` and `app.*` actions tell the app apart.
- **I-006 Deployment target iOS 26.0.** Liquid Glass and current SwiftUI APIs; the owner's iPhone 14
  Pro runs iOS 27. iOS 27-only APIs need `if #available`.
- **I-007 Hand-made Xcode project with synchronized folders.** No XcodeGen/Tuist: the project is
  committed and needs no generator; new files appear without editing the project.
- **I-009 Product and design choices wait for the owner.** The owner asked (4 Dec) that tab
  structure, first screens, widgets, Face ID lock, notifications, name, bundle id and icon variants
  be decided by him. Each is a question with options and a recommendation in
  `DECISIONS-FOR-OWNER.md`; identifiers in the project are placeholders set in one xcconfig.
- **I-010 Owner decisions, 4 Dec 2026.** Palette "Deep forest" (dark) + system light; the web's
  phone navigation (Home, Timeline, centre Add, Questions, More; Add became a separate + beside the
  four tabs in UI3, 4 Dec); full parity in the first TestFlight build; Face ID / Touch ID lock as a
  user choice; Safe to spend widget on the Home Screen and Lock Screen in the first build. Answers
  from Anik overnight are provisional and listed for the owner's morning review.
- **I-011 The branded email adds a 6-digit code; links on both hosts (owner, 4 Dec 2026).** Resend
  via custom SMTP makes branded templates possible, so the email carries a 6-digit code (typed or
  autofilled in the app, no hop through Safari) and a link to `/auth/confirm` that opens the app as
  a universal link. Hosts, path, type and `via` are configuration (`Config/Identity.xcconfig`).
  The passkey relying party is the server's `rpId` (today and for good `nett-ledger.vercel.app`),
  and both hosts are `webcredentials` domains, so no existing passkey is lost. (Its `code`/`pkce`
  mode switch is replaced by I-012.)
- **I-012 No sign-in mode: one send, both links (orchestrator and web thread, 4 Dec 2026).** A
  build can't be flipped once it is on someone's iPhone, so every build sends the one PKCE request
  to `nett://auth/callback` and handles both today's `nett://auth/callback?code=…` and the branded
  `/auth/confirm?…&via=app` link, each behind every guard; the code field is always on "Check your
  email" as the secondary path. A build of this version or later works before and after the Resend
  cutover; nothing flips on the day. `NETT_EMAIL_SIGN_IN_MODE` and its key are gone (a test scans
  the build settings, the Info.plists and the code for it). GoTrue v2.199 was proved to verify both
  the code and the token hash of a PKCE request (`docs/ios/EMAIL-SIGN-IN-PROOF.md`).
- **I-008 Widgets read a snapshot, never the network.** No session use outside the app and the share
  extension; the Lock Screen value is `privacySensitive`.
