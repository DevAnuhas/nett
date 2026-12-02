# Bank parser plug-ins

Contract: `BankParser` in `../types.ts`, registry in `index.ts`, rules in docs/ARCHITECTURE.md §4. Formats: docs/bank-formats.md (synthetic samples of real layouts).

## Layout

- `index.ts`: `PARSERS`, sender routing, `parseSms` (drops OTPs first), `detectStatementParser`, re-exports `isOtp` and `normalizeMerchant`.
- `otp.ts`: `isOtp`. Catches `OTP` as a word (also `O.T.P`, `OTPs`, `OTP000000`), "one time password/passcode/PIN/code" with any spacing or hyphens, "verification code", "passcode", after NFKC and zero-width stripping. One exception: a money-moved alert (`<CCY> <amount> debited|credited from|to AC ...`) whose only OTP mention is a "do not share OTP" footer, which every Sampath debit carries.
- `merchant.ts`: `normalizeMerchant` and `descriptorCountry`. Applies removal rules to a fixed point (idempotent by construction, property-tested).
- `data/places.ts`: Sri Lankan city names, city abbreviations and the country codes stripped from descriptors.
- `shared/`: text, CSV, dates and time zones, amounts, SMS pieces, statement pieces, classification pieces, and the ZIP/DEFLATE guard used before SheetJS.
- `banks/<code>/`: `index.ts` (the plug-in), `sms.ts`, `statement.ts`, `classify.ts`, `fixtures/` (synthetic samples and writers that produce exact SMS texts and statement files; used by tests and `scripts/gen-scenarios.ts`).

Tests: `packages/core/test/parsers/**`. Generated end-to-end scenarios: `packages/core/test/fixtures/scenarios/` (see its README).

## Rules every plug-in follows

- Total: parsers never throw. Unknown text is `{ type: 'unrecognised' }`, bad files are `{ ok: false, error, detail }`. Each entry point has a last-resort `try/catch`, and fuzz tests feed random text and bytes.
- Money through `money.ts` only (integer minor units). Zero-amount alerts are `unrecognised` (no money moved).
- SMS times are the owner's local time (`SmsInput.timeZone`, invalid zones fall back to Asia/Colombo) and come out as ISO 8601 with the offset. `merchantRaw`/`location` are as printed with whitespace collapsed; `merchant` is `normalizeMerchant(merchantRaw)`.
- Statement rows come back in file order with signed amounts, `seq` from 0, and descriptions with whitespace runs collapsed (column padding is not information). Opening/closing come from the file when it prints them, else they are derived from the first/last row.
- `sniffStatement` decides by content, never by file name or extension.
- Files over 10 MB are refused before parsing.

## Bank notes

ComBank (`combank`, sender `COMBANK`):

- The CSV has no statement period: it is taken from the first and last transaction dates, so a checkpoint never claims more than the file covers.
- Credit SMS have no date: the receive date in the owner's zone is used, or the day before when the credit time is more than 10 minutes after the receive time (a 23:58 credit received at 00:04).
- ATM fees are their own statement row: no folded-fee patterns.

Sampath (`sampath`, sender `SAMPATHTXN`):

- Only debit SMS exist; anything else is `unrecognised`.
- XLSX is read with SheetJS from bytes. Every ZIP is validated first (`shared/zip.ts`): SheetJS 0.20.3 loops forever on some truncated archives and on corrupt DEFLATE data, so each entry's stream is checked by `shared/inflate.ts` (which always terminates) exactly as SheetJS will read it. Legacy binary `.xls` is refused; the same layout re-saved as CSV is read with our CSV reader.
- `DR/CR` decides the sign when present; the printed sign is used only without it.
- Rows outside the printed statement period are an error (`row_outside_period`).
- Folded ATM fee: notes in Rs 100 units, known remainder Rs 30.00 (`5,030.00` = 5,000 cash + 30 fee).

## Adding a bank

1. Create `banks/<code>/` with `sms.ts`, `statement.ts`, `classify.ts`, `index.ts` exporting a `BankParser`, and `fixtures/` with the synthetic samples from docs/bank-formats.md plus builders for every template.
2. Add one line to `PARSERS` in `index.ts`. Order matters only for statement sniffing (first match wins), so make `sniffStatement` specific.
3. Tests in `packages/core/test/parsers/<code>/`: every template and variant, round-trips through the fixture builders, fuzz (never throws), and `classifyRow` for every description family.
4. Nothing else in Nett changes.

## Extending the place lists (`data/places.ts`)

- Add a town exactly as banks print it, upper-case, alphabetical. Multi-word names are fine (`MOUNT LAVINIA`); spelling variants are separate entries (`WELLAWATTA`, `WELLAWATTE`).
- Five letters minimum, and avoid names that are also common English or brand words: they would be stripped from real merchant names ending with them. Names of seven letters or more are also stripped when glued to the merchant (`STRCOLOMBO` -> `STR`) and when truncated to six or more letters (`NUGEGOD`).
- Country codes are deliberately incomplete: codes that collide with words banks print at the end of names (`CO`, `BR`, `IT`...) are left out.
- Add a case to `packages/core/test/parsers/merchant.test.ts` for every addition; the idempotence property test covers the rest.
