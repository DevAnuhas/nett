# The "nett" iPhone Shortcut

nett reads bank SMS through a prebuilt, signed Shortcut called **nett**. The user adds it once from Settings or onboarding ("Add the nett Shortcut"), pastes a device token when Shortcuts asks, and makes one Message automation whose only action is **Run Shortcut → nett**.

## What it does

1. **Text** = the Shortcut Input's **Content** when it has one (a Message), otherwise the input as text (**Get Text from Input**: a test run or a shared text).
2. **Sender** = the input's **Sender** when it has one, otherwise empty.
3. If the text matches the **OTP pattern** → **Stop**. One-time codes never leave the phone.
4. If the text does **not** match the **bank alert pattern** → **Stop**. Personal messages never leave the phone.
5. **Format Date**: the current date as ISO 8601 with time (`received_at`).
6. **Text**: the device token (filled by the import question, below).
7. **Get Contents of URL**: `POST` to the ingest URL, header `Authorization: Bearer <token>`, JSON body `{ text, sender, received_at }`.
8. **Nothing**: no result is shown and there is no notification.

The server repeats every check: it drops OTPs before storage (`isOtp`), and stores a text only when its sender is a bank the user has, or when the sender is empty or unknown and the text parses as that bank's alert (D-030, D-048).

**Format notes.** Action identifiers and keys follow Apple's own gallery shortcuts and the keys named in WorkflowKit's and ActionKit's localisation tables. **Match Text** is an App Intent action: its parameters are the intent's `text`, `pattern` and `caseSensitive` (ActionKit's `Actions.intentdefinition`), and without a pattern it falls back to `[0-9a-zA-Z]`, which matches almost anything. macOS 27.2 still reads the legacy `WFMatchTextPattern` key (v1 filtered correctly there). Since v2 the generator writes both, so no Shortcuts version can fall back to the default.

## The import question

The token's Text action is wired to an **Import Question**, "Paste your nett device token". Shortcuts asks it once, when the shortcut is added, and writes the answer into that Text action; it is not stored anywhere else. To use another token later, add the shortcut again (or edit the Text action). The token can only send SMS: it can never read the ledger.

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

**Local verification builds** never touch the repo: `--out <dir>` writes `<dir>/nett.unsigned.shortcut` and `<dir>/nett.shortcut` only. Example: `--url http://127.0.0.1:54321/functions/v1/ingest --version 1 --out /tmp/nett-local`.

## How it is served

`/shortcuts/nett-v<version>.shortcut` is public (the proxy skips `/shortcuts/`), with:

- `Content-Type: application/octet-stream`. The Shortcuts app declares the `com.apple.shortcut` type by the `.shortcut` extension only, with no MIME type, so the attachment's filename decides the type.
- `Content-Disposition: attachment; filename="nett.shortcut"`. The filename also names the shortcut "nett", which the automation and the "Send a test" link rely on.
- `Cache-Control: public, max-age=31536000, immutable`.

`e2e/journeys/s01-shortcut-file.spec.ts` checks the headers and the signed file's `AEA1` magic.

## The test alert

"Send a test" runs the shortcut with `SHORTCUT_TEST_ALERT`: a ComBank purchase in the bank's exact format, so the phone's filter passes it, with `NETT-TEST` as the merchant. Ingest recognises the marker after the token check and rate limit, answers `202 { "status": "test" }`, marks the device as heard from and audits `ingest.test`. It stores nothing.
