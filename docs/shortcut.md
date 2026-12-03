# The "nett" iPhone Shortcut

nett reads bank SMS through a prebuilt, signed Shortcut called **nett**. The user adds it once from Settings or onboarding ("Add the nett Shortcut"), pastes a device token when Shortcuts asks, and turns on the Message trigger it carries (iOS 27, "Turn it on"). On iOS 26 they make one Message automation whose only action is **Run Shortcut → nett** instead.

## What it does

0. **Trigger** (iOS 27): "When I receive a message where Message contains" a single space. Practically every text runs the shortcut and becomes its input; the steps below decide what is sent. See [The trigger](#the-trigger-ios-27).
1. **Text** = the Shortcut Input's **Content** when it has one (a Message), otherwise the input as text (**Get Text from Input**: a test run or a shared text).
2. **Sender** = the input's **Sender** when it has one, otherwise empty.
3. **Replace Text** twice (regular expressions):
   - _visible_ = the text without zero-width characters and soft hyphens
   - _checked_ = _visible_ without the banks' do-not-share footers ("Get protected -Do not Share OTP")
4. **Stop on a one-time code.** _visible_ mentions one (any OTP mention, one-time/verification/security/login code phrasings, "Enter 000000 to approve", TAN), unless it is a money-moved alert ("LKR 500.00 debited from AC …") with nothing code-like left in _checked_. This is the server's `isOtp`, step for step, from the same pattern sources (`packages/core/src/parsers/otp.ts`), so one-time codes stop on the phone (but for the NFKC gap below).
5. **Stop** unless _visible_ matches the **bank alert pattern**. The shortcut only sends texts that look like a bank alert; nett keeps only real alerts and never stores anything else.
6. **Format Date**: the current date as ISO 8601 with time (`received_at`).
7. **Text**: the device token (filled by the import question, below).
8. **Get Contents of URL**: `POST` to the ingest URL, header `Authorization: Bearer <token>`, JSON body `{ text, sender, received_at }`. The text is sent as it arrived; the server cleans it itself.
9. **Nothing**: no result is shown and there is no notification.

The decision is `shortcutDecision` in `packages/core/src/parsers/shortcut.ts`. A test runs the generated workflow through a small interpreter on the whole corpus and checks it makes the same call. `scripts/shortcut/check-icu.ts` runs it in ICU on a Mac.

**What the phone cannot do.** The server's `cleanText` applies NFKC and collapses whitespace; Shortcuts has neither. The OTP letters themselves are matched in full-width form too (`ＯＴＰ`), but other code words in full-width or compatibility forms (`ｌｏｇｉｎ ｃｏｄｅ`), and full-width digits in the "Enter … to approve" form, pass the phone. The server's `isOtp` drops them before anything is stored. `PHONE_GAP_TEXTS` lists them, and a test keeps that list honest.

The server repeats every check: it drops OTPs before storage (`isOtp`). It stores a text only when its sender is a bank the user has, or when the sender is empty or a contact's name and the text parses as that bank's alert. A text from a number is never routed by its content (D-030, D-048).

**Format notes.** Action identifiers and keys follow Apple's own gallery shortcuts and the keys named in WorkflowKit's and ActionKit's localisation tables. **Match Text** is an App Intent action: its parameters are the intent's `text`, `pattern` and `caseSensitive` (ActionKit's `Actions.intentdefinition`), and without a pattern it falls back to `[0-9a-zA-Z]`, which matches almost anything. macOS 27.2 still reads the legacy `WFMatchTextPattern` key (v1 filtered correctly there). Since v2 the generator writes both, so no Shortcuts version can fall back to the default.

## The import question

The token's Text action is wired to an **Import Question**, "Paste your nett device token". Shortcuts asks it once, when the shortcut is added, and writes the answer into that Text action; it is not stored anywhere else. To use another token later, add the shortcut again (or edit the Text action). The token can only send SMS: it can never read the ledger.

## The trigger (iOS 27)

iOS 27 has no Automation tab: an automation is a shortcut whose first line is its trigger. Since v4 the nett shortcut carries one.

**Format** (structure only). The trigger is not an action: it is the root key `WFWorkflowTriggers`, beside `WFWorkflowActions`.

```
WFWorkflowTriggers: [
  { WFTriggerIdentifier: "WFMessageTrigger",
    WFTriggerSerializedParameters: {
      WFMessageConditions: {                      # a content predicate table
        WFSerializationType: "WFContentPredicateTableTemplate",
        Value: { WFActionParameterFilterPrefix: 1,
                 WFContentPredicateBoundedDate: false,
                 WFActionParameterFilterTemplates: [
                   { Property: "Message", Operator: 1, Removable: false, Values: { Text: " " } } ] } } },
    WFTriggerUUID: "<uppercase UUID>" } ]
```

`Operator: 1` is "contains". `messageTrigger` in `scripts/shortcut/workflow.ts` writes it.

**Where it comes from.** The keys are in macOS 27.2's WorkflowKit. Exported iOS and macOS 27 automation shortcuts use the same three trigger keys (identifier, serialized parameters, UUID) and the `WFMessageConditions` predicate table; one real export shows the row's `Property: Message` and `Operator: 1`. On 4 Dec 2026 the owner imported a candidate (v3's actions with this trigger) on this Mac, and Shortcuts showed its first line as "When I receive a message where Message contains ' '". Not confirmed: a byte-for-byte comparison with an export of a trigger made by hand (none could be saved).

**Signing proves nothing here.** `shortcuts sign` signed every variant tried, including an unknown trigger identifier, a malformed predicate and a `WFWorkflowTriggers` that is not a list. It keeps the header unchanged, so a signed file can carry a trigger, but only Shortcuts' import shows whether one is valid.

**Whether it runs is not in the file.** An imported trigger arrives with **Automation off** and **Confirm Before Run on** (the owner's import). Step 2 of the guide, "Turn it on":

1. Shortcuts → **Library** → **nett**
2. **Edit**, then the small **›** at the end of "When I receive a message where" (not the ×)
3. **Automation** on, **Confirm Before Run** off
4. **ⓘ** → **Privacy** → **Allow Running When Locked** on, so it runs while the phone is locked
5. back

**One space.** "Message contains" a single space runs the shortcut on any text with a space in it. A one-word text does not run it; no bank alert is one word.

**`shortcuts run` skips the trigger.** It runs the actions on the input it is given (text or a file), so the CLI checks the filter, not the trigger. On an iPhone the trigger hands the shortcut the Message itself, whose **Content** and **Sender** the first two steps read; a test interprets the workflow on the whole corpus both ways (plain text, and a Message from a bank sender or none) and requires the same call.

**iOS 26** has no triggers inside shortcuts. The guide keeps its Message automation (Automation tab → + → Message, one space in Message Contains → Run Immediately → Next → nett) under a collapsed "On iOS 26?". Telling the version from the user agent is not reliable: Safari has frozen the iOS version in it at 18.x since iOS 26 (D-047).

**The first request asks once.** A newly added shortcut asks "Allow … to connect to …?" before its first request; on a Mac, `shortcuts run` waits for that answer. The guide's check step asks for **Send a test** once by hand and **Always Allow**, so the first real alert does not wait on it.

## Where the patterns come from

Both patterns live in `packages/core/src/parsers/shortcut.ts`:

- **Alert pattern:** every bank plug-in declares a content signature for each alert type it parses (`COMBANK_ALERT_SIGNATURES`, `SAMPATH_ALERT_SIGNATURES`, next to the templates). The parser can only return declared types, so a new template without a signature fails the type check and `packages/core/test/parsers/shortcut-patterns.test.ts`.
- **OTP pattern:** every phrasing of a one-time code the server's `isOtp` drops (D-023).

Shortcuts' Match Text uses ICU regular expressions; the repo tests them as JavaScript. The patterns stay in the subset both read the same way (documented in `shortcut.ts`, enforced by `icuSubsetProblems`). On a Mac, `bun scripts/shortcut/check-icu.ts` runs the whole corpus through `NSRegularExpression` and JavaScript and fails on any difference.

## Rebuild, re-sign, bump the version

Rebuild whenever a parser's signatures, the OTP pattern, the generator (`scripts/shortcut/workflow.ts`) or the ingest URL change. `packages/server/test/unit/shortcut/shortcut-file.test.ts` fails until you do. macOS only (`plutil`, `shortcuts sign`):

```sh
bun scripts/shortcut/generate.ts \
  --url https://qvyiwmqswyertmqhqugc.supabase.co/functions/v1/ingest \
  --version <next version>
```

This writes:

- `shortcut/nett.unsigned.shortcut`: the workflow plist (binary, via `plutil`)
- `apps/web/public/shortcuts/nett-v<version>.shortcut`: signed with `shortcuts sign --mode anyone`, so any iPhone can import it
- `shortcut/manifest.json`: the version, URL, both patterns and the files' hashes

Then:

1. set `SHORTCUT_VERSION` in `apps/web/src/lib/shortcut/file.ts` to the new version
2. delete the previous `nett-v<old>.shortcut` (phones that added it keep working; the path is only used while adding)
3. commit all of it

The path is versioned because the file is cached as immutable for a year.

The generator refuses an `http:` ingest URL for the shipped file; only a local `--out` build may use one.

## Proof and lifetime of the signed file

`bun scripts/shortcut/verify-signed.ts` (macOS) proves the served file is the committed one:

- it reads the signing certificate chain from the AEA auth data
- it verifies the signature and unwraps the payload with `aea decrypt -sign-pub <leaf key>`
- it diffs the payload's `Shortcut.wflow` against `shortcut/nett.unsigned.shortcut`; only `WFWorkflowClientVersion` may differ (signing rewrites it)
- it checks that the chain ends at Apple Root CA - G3, and that the leaf's expiry is the manifest's

The current file's signing certificate expires on 16 Dec 2027. It is issued through Apple System Integration CA 4 and Apple Root CA - G3. Every `shortcuts sign` fetches a fresh leaf, so the date moves with each re-sign; the manifest records it (`signingCertificate`). A test fails 90 days before it, so rebuild and re-sign before then. Phones that already added the shortcut keep it; only adding it from the site needs a valid signature.

**Local verification builds** never touch the repo: `--out <dir>` writes `<dir>/nett.unsigned.shortcut` and `<dir>/nett.shortcut` only. Example: `--url http://127.0.0.1:54321/functions/v1/ingest --version 1 --out /tmp/nett-local`.

## How it is served

`/shortcuts/nett-v<version>.shortcut` is public (the proxy skips `/shortcuts/`), with:

- `Content-Type: application/octet-stream`. The Shortcuts app declares the `com.apple.shortcut` type by the `.shortcut` extension only, with no MIME type, so the attachment's filename decides the type.
- `Content-Disposition: attachment; filename="nett.shortcut"`. The filename also names the shortcut "nett", which the automation and the "Send a test" link rely on.
- `Cache-Control: public, max-age=31536000, immutable`.

`e2e/journeys/s01-shortcut-file.spec.ts` checks the headers and the signed file's `AEA1` magic.

## The test alert

"Send a test" runs the shortcut with `SHORTCUT_TEST_ALERT`: a ComBank purchase in the bank's exact format, so the phone's filter passes it, with `NETT-TEST` as the merchant. Ingest recognises the marker after the token check and rate limit, answers `202 { "status": "test" }`, marks the device as heard from and audits `ingest.test`. It stores nothing.

## Verified on a Mac, and what still needs an iPhone

Checked on macOS 27.2 (3 Dec 2026) with local builds (`--out`, ingest URL `http://127.0.0.1:54329/ingest`), run by identifier (`shortcuts run <id>`). That endpoint ran the same `createIngestHandler` the edge function wraps, on a test database:

- **Signing and import.** The signed file imported into Shortcuts. The import question wrote the pasted token into the Text action the `Authorization` header reads; the server confirmed the request carried exactly the test device's token. Paste the token straight after copying it: once, another token on the clipboard was pasted and every request got 401.
- **Filtering (v3).** On eight samples, exactly three requests left the phone: a ComBank purchase, a Sampath debit (with its "Do not Share OTP" footer) and the `NETT-TEST` alert. Five sent nothing, so there was no request, no audit row and no original for any of them:
  - `000000 is the OTP for LKR 5,000.00 txn from your card ending 1234`
  - `OTP for your purchase … card ending 1234 : 000000`
  - the same kind of OTP with a zero-width space inside "OTP"
  - a personal message
  - `I took 5000 from your card ending 1234 lol`
- **Proof.** `scripts/shortcut/verify-signed.ts` verified each local build's AEA signature, and its payload differed from the committed plist only in the ingest URL and the client version.
- **Request shape.**
  - `POST` with `Content-Type: application/json`
  - `Authorization: Bearer <41-character token>`
  - body `{ text, sender, received_at }`, with `received_at` like `2026-12-03T17:10:15+05:30` and `sender: ""` for text or file input
- **Ingest.** Both alerts were stored under `COMBANK` and `SAMPATHTXN` (sender empty, routed by content, D-048) and became estimated purchases on the right places. The audit shows two `ingest.sms` accepted and the `ingest.test` rows. (Earlier v2 runs: the same alerts sent again were `duplicate`.)
- **Test alert.** `shortcuts run` with the test alert, and the `shortcuts://run-shortcut?name=nett&input=text&text=…` link itself, both answered `202 test`. The device was marked heard, `ingest.test` was audited, and nothing was stored.
- **ICU.** `scripts/shortcut/check-icu.ts` found ICU and JavaScript identical on every pattern and text.

**v4 (4 Dec 2026), the trigger.** A candidate, v3's exact actions with the Message trigger as its first line and a local ingest URL, was imported on the Mac. Shortcuts showed "When I receive a message where Message contains ' '", with Automation off and Confirm Before Run on. The shipped v4 file differs from that candidate only in its ingest URL and the version in its comment (same trigger, same actions).

Run by identifier (`shortcuts run <id> --input-path`, 15 s each) without the network: the new import had not yet been allowed to connect, so a text the filter passes waits at Get Contents of URL for that one-time question, and a text it stops ends at once.

| Sample                                                              | Result                             |
| ------------------------------------------------------------------- | ---------------------------------- |
| ComBank purchase                                                    | reached the request (waited, 15 s) |
| Sampath debit with its "Do not Share OTP" footer                    | reached the request (waited, 15 s) |
| `NETT-TEST`                                                         | reached the request (waited, 15 s) |
| `000000 is the OTP for LKR 5,000.00 txn from your card ending 1234` | stopped (0.6 s)                    |
| `OTP for your purchase … card ending 1234 : 000000`                 | stopped (0.4 s)                    |
| the same kind of OTP with a zero-width space inside "OTP"           | stopped (0.3 s)                    |
| a personal message                                                  | stopped (0.4 s)                    |
| `I took 5000 from your card ending 1234 lol`                        | stopped (0.4 s)                    |

So with the trigger first, the input still reaches the filter and the filter makes v3's calls. The ingest end of v4 was not re-run (it needs that one Allow click); v3 passed it end to end above, and v4's actions are v3's.

Not provable without an iPhone:

- **The trigger's input.** Whether the trigger hands the shortcut a Message whose `Content` and `Sender` are filled, and what `Sender` holds (the bank id, a contact name or a number). If `Content` is empty, the shortcut falls back to the input as text; routing by content (D-048) covers a missing or unexpected sender.
- **Turning it on.** Whether, with Automation on, Confirm Before Run off and Allow Running When Locked on, the trigger runs on every text without asking, locked or not, and whether the first automated run waits on the one-time connect question when Send a test was skipped.
- **iOS 26 and the trigger header.** Whether iOS 26 imports a file carrying `WFWorkflowTriggers` (it has no triggers inside shortcuts, so it should ignore the key).
- **Import from the site.** Whether Safari on iOS hands the downloaded `nett.shortcut` (`application/octet-stream`, attachment) to Shortcuts, and how the import question looks there.
- **Clipboard.** Whether iOS Safari keeps the tap for `navigator.clipboard.write` with a `ClipboardItem` holding a promise. Tested in Chromium only, including the fallback when the write is refused.
- **"Send a test".** The `shortcuts://` link opened from Safari on an iPhone.
- **Production.** The production-URL build against the deployed function.
