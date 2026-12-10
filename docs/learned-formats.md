# Learned formats: statements and SMS from any bank (design)

Nett reads ComBank and Sampath with hand-written plug-ins (ARCHITECTURE §4). Every other bank is manual today. This design lets AI learn a bank's statement layout or SMS wording **once**, as a template, and lets code read every later file or message in that format deterministically, without AI. The decision is [D-131](DECISIONS.md#d-131-learned-formats-ai-proposes-a-template-code-reads-and-checks-every-file).

Nothing is sent until the owner approves a new disclosure (§2.5). Until then the code is complete, tested with recorded synthetic model answers, and switched off.

Contents: §1 the engine · §2 what is sent · §3 templates and storage · §4 validation · §5 SMS confidence · §6 limits · §7 files and runtimes · §8 the flows · §9 owner questions.

## 1. One engine: learn, apply, check, then the existing pipeline

| Step         | Who               | Input                                       | Output                                     |
| ------------ | ----------------- | ------------------------------------------- | ------------------------------------------ |
| **Learn**    | the model, once   | a minimised example (§2)                    | a template proposal (strict schema)        |
| **Resolve**  | code              | the proposal, the real file, the account    | a template, or a refusal                   |
| **Apply**    | code, every time  | a saved template and a file or message      | a `ParsedStatement` or a `ParsedSms`       |
| **Validate** | code, every time  | what Apply produced, and the file           | pass, or the exact mismatch (§4)           |
| **Write**    | the existing code | a validated `ParsedStatement` / `ParsedSms` | `importStatement` / `ingestSms`, unchanged |

1. **The model never produces ledger rows.** It answers which column holds the date, which holds money out, where the opening balance is printed. Code reads every value from the real file with that map.
2. **Everything that depends on a value is decided by code.** The model sees no number and no month or day name (§2), so it cannot choose a date order, a decimal mark or an amount. Code infers the date format and reads the amounts from the real file (§3.2).
3. **Which way the balances point is code's or the person's, never the model's.** Flipping every amount and every balance together still chains, opens and closes to the cent, so arithmetic alone cannot tell the orientation. A bank account's balances are what it holds; a card's direction is proven by DR or CR printed on its balances, or asked once per card layout (§3.2). An answer that disagrees is held.
4. **Nothing reaches the ledger unless validation passes** (§4). A template that fails on the file it was learned from is never saved as active, and the file is held with the exact row and difference (§8.1).
5. **The fast paths stay.** Detection order: the registered plug-ins (ComBank, Sampath, any added later), then the person's saved templates, then learning (only when switched on), then today's honest "Nett can't read this bank's files yet".
6. **A repeat never calls the model.** A file whose header row matches a saved template of the same file type and separator, or an SMS that matches a learned wording, is read by code alone.

## 2. What is sent, minimised

Pinned by type in `packages/server/src/contracts-formats.ts`. A type test fails when a field is added. A new field needs a new disclosure version.

### 2.1 Spreadsheets and CSV (`StatementLayoutRequest`)

- **Part of one sheet**: the row taken for the table's column headings, up to 10 non-empty rows just above it and up to 8 non-empty rows after it, wherever they are in the file; or, when no table is found, the first 19 non-empty rows of the first sheet that has any. At most 12 columns, each cell cut to 60 characters, back to the last whole word (so a name word is never sent in part).
- **Masked, shape-preserving** (`maskValues`): every email address first; then every number in any script (`\p{N}`) together with the rest of the word it is in (`FT1234ABCD` is `##########`); then every word that is a month or weekday name in English, Sinhala or Tamil, or an English short form of one (`Sept`, `Weds`), letter by letter as `@`, however it is joined (`03_Nov_2026` is `##_@@@_####`). `03/12/2026` is `##/##/####`, `-1,250.00` is `-#,###.##`. Separators, currency codes, `DR`/`CR` and other words stay, so the layout is learnable.
- **The owner's name words of three letters or more are removed** (the scrubber's `nameTokens`), from every cell, leaving the mask around them as it was.
- What stays: labels (`Opening Balance`, `Debit`), and the descriptions of those rows, which can contain merchants, the names of people paid, and the person's name and address as the bank printed them (except their profile name's words of three letters or more). Amounts or dates written out in words are not masked. The disclosure says all of this, word for word.
- The container (`csv`, `xlsx`, `pdf_text`). Nothing else: no file name, no account, no bank chosen by the person, no history.

### 2.2 PDF statements with a text layer (a later change)

The same request as §2.1, built from the PDF's text layer (§7), masked exactly as a spreadsheet is, so a text PDF sends no more than a CSV does and the drafted disclosure already covers it. Not built yet: it needs a PDF reader in both runtimes, which comes with photos in a later change.

### 2.3 SMS (`SmsTemplateRequest`)

- **One stored message**, from a sender the person bound (§8.2); a plug-in bank's sender they never bound is read by its plug-in and never learned from. Learning is asked for that one message; the next in the same wording is read by code.
- **Filtered first**: one-time codes never reach storage (the endpoint's `isOtp` in production; inside ingest, a code first, whoever sent it), and for learning the bound sender's stricter filter (`isSecurityText`, core `formats/sms-filter.ts`: codes, PINs, passwords, sign-ins, devices, verification, blocked cards) refuses before any request exists. It reads past a bank's do-not-share warning only on an alert of money that moved with no code standing alone and no words asking for a number (§8.2 step 2, D-132), so a footed alert is sent with its warning words.
- **Masked as a statement is** (`maskSmsExample` uses `maskValues`, §2.1), at most 400 characters, single-spaced. **The sender is masked too**: a sender the person bound can be a phone number. `smsTemplateRequest` refuses to build a request with any number left in either field.
- Nothing else: no account, no history, no profile name (the message's words go as the bank wrote them, so they can include the person's own name; the disclosure says so).

### 2.4 Photos and scanned PDFs (a later change)

A photo or a scanned PDF has no text to mask. The page image is the only way to read it, and it carries real amounts, balances, the name and address as printed. It is also the only case without a deterministic repeat: without OCR in both runtimes (§7), **every** such upload would need the model to transcribe the page into a table, which code then applies a template to and validates (the running balance catches a misread digit). That is a different promise (real contents, every time), so it waits for its own disclosure version and a per-upload confirmation (owner question 3, §9).

### 2.5 The gate stays shut until the owner approves the words

The approved disclosure (`AI_DISCLOSURE`, version `2026-12-09`) promises Nett never sends "balances, raw bank messages". Masked examples are still bank messages and statement rows, so:

- **The switch** is `FORMAT_LEARNING.enabled` (`packages/server/src/formats/config.ts`), **false**, and frozen.
- **It cannot turn on by itself.** `formatLearningOn()` is true only when the switch is on **and** the current `AI_DISCLOSURE` is approved, is not a draft, says it covers learning (`learnsFormats: true`) and is at least the learned-formats version. A later disclosure that drops the learning words cannot keep learning on. Unit tests hold each condition.
- **The draft** is `AI_DISCLOSURE_FORMATS_DRAFT` in `packages/core/src/ai-disclosure.ts` (`approved: false`). It adds the learning sentences, `LEARNING_SENT` (the one source the web's learn step renders as it is), and keeps every approved sentence word for word except two that learning would make untrue: what is never sent no longer lists raw bank messages, and no longer says the profile name is never sent (a statement or message carries it as the bank printed it). It is not exported to the iPhone app and is not shown to anyone until it is approved and becomes `AI_DISCLOSURE`; people then agree again, as for any new version (docs/ai.md §8).
- **Off means today.** An unknown statement is `failed` with `unsupported` and today's words ("This file is not a statement Nett can read yet."); the app API's frozen fixture for an unreadable file is unchanged. No offer reads anything, no model call is made, and no request is built. One change reaches every import, switch on or off: an answered hold is hidden (§8.1, step 5).

## 3. Templates

### 3.1 Scope: per person now, shared later (owner question 1)

- **Built: per person.** `nett.learned_formats` is an owner table under RLS, like every other. A template learned from one person's file reads only that person's files.
- **Proposed for later: shared layouts.** A template holds layout only (header labels, column positions, the date format, label words, SMS literal wording), never a value. Sharing it across people for the same bank would mean the second person's first file needs no model call. The risk: anyone can upload a crafted file, so a shared template must not be trusted because one person's file validated. Recommendation: share only templates promoted by review into code (a "learned" plug-in in `packages/core/src/parsers/learned/`, data plus fixtures), the way a bank is added today.

### 3.2 The statement template (`StatementTemplate`, `packages/core/src/formats/statement-template.ts`)

```
schema 1
container        csv | xlsx | pdf_text, and the CSV delimiter
header           the header row's labels, normalised (the key that finds it again)
date             column, and the date format code inferred from the real file
valueDate        column | null
description      1–3 columns, joined with a space
amount           signed (column, negative means money out or in)
               | debit_credit (money-out column, money-in column)
               | typed (amount column, type column, the money-out and money-in markers)
balance          column | null, and whether an unmarked balance is what is owed (decided by code)
order            oldest first | newest first
labels           opening, closing, total money out, total money in, account number, currency, period
currency         printed as a code under a label, or fixed (the account's)
endMarkers       labels that end the table ('Total', 'Closing balance')
```

- **Resolving a proposal**: every column number must name a filled cell of the header row the model points at, and that row must hold labels, not data (no run of four digits). Each column has one meaning. Labels and end markers must be words the sample prints at the start of a **heading or summary cell**: a header cell, or a cell that labels a value in a row that is not a payment: the value beside it (`Total` beside its sums), after its colon in the same cell (`Opening Balance: 25,000.00`; without a colon only an amount or a date may follow), or under it in a row of two or more labels over values. A currency is a real ISO code; a code that is also a word (`TOP`, `ALL`) and the forms the reader also takes (`lkr`, `Rs`) count only beside a currency label, so `POS`, `REF` or a name beside `TOP` make nothing a value. Below the header every text column (not the date, money, balance or value date) labels only a value beside it, whichever column the answer called the description. Labels are checked against the rows actually sent, the owner's name words removed. Never a payment's description, a description carried onto the next line, or the bank's or the person's name and address above the table; at most 60 characters, with no number, `#` or `@`. Markers (`DR`, `CR`) must be one to eight letters, different for each direction. Unknown keys, a missing field, or a combination that does not make sense refuse the proposal (`invalid_template`), and nothing is saved.
- **The orientation is code's or the person's** (`formats/orientation.ts`). A bank account prints what it holds, so its balances are never "what is owed". A `DR` or `CR` printed on a balance decides that balance. A card's unmarked balances prove nothing alone: a card that prints what is owed and one exported with signed balances look the same, all positive, all negative or both. So the person is asked once per card layout, about the closing (or the latest running) balance as printed: "Is Rs 2,750.00 what you owe on this card?" (`card_direction`). The answer becomes the layout's orientation, saved with it, so later files in that layout are not asked again. A model guess that disagrees with what code proved is held (`orientation`); the person's answer is used as it is, whatever the model guessed. With the orientation fixed, a model that swaps money in and money out fails the running balance.
- **Code infers the rest from the real file**: the date format (the one supported format that reads every date cell in the rows' order; two that both fit, as with `03/04` either way, is `ambiguous_dates`, and the person is asked day first or month first, §8.1), and the amounts (`parseAmount`, numeric cells as Sampath reads them).
- **Finding it again**: a file matches a template when it is the same file type with the same separator, and one of its first 60 visible-sheet rows equals the template's `header` exactly. The first saved template that matches is applied. A matching template whose file then fails validation holds the import (§4); it never falls through to another reading. A hidden XLSX sheet is never sampled or matched.

### 3.3 The SMS template (`SmsTemplate`, `packages/core/src/formats/sms.ts`)

Per sender (in `normalizeSender`'s form, §8.2): the example's wording cut into literal pieces and typed slots (`amount`, `currency`, `account`, `merchant`, `date`, `time`, `balance`, `other`), and the kind (`card_purchase`, `atm_withdrawal`, `account_credit`, `transfer_out`, `declined`), compiled by code into one anchored regular expression. The model answers which kind it is and copies each slot's text from the masked example; code finds every slot in order and keeps the wording between them. In that wording a run of `#` reads any word with a number in it, and a run of `@` any month or day name, at any length (`on Sat` learned reads `on Tuesday`). Refused, never saved active:

- **The slots a kind needs**: exactly one amount; an account for everything but a decline; a merchant for a purchase or a decline; a time only with a date; no free-text slot pressed against another.
- **Wording of its own**: at least 8 letters outside the slots.
- **The bank's own words agree with the direction.** A single message has no running balance, so its wording proves its sign: money out must say so (`debited`, `used`, `withdrawn`, `paid`, …) and must not say money came in (`credited`, `received`, `deposit`, …); a credit the reverse; a decline must say `declined`, `failed` or `insufficient`.
- **A date that reads one way near the day it arrived** (within 3 days).
- **A sure reading of the real message** it was learned from.

### 3.4 Storage (`nett.learned_formats`, migration `20261210100000_learned_formats.sql`)

| Column                     | Meaning                                                                      |
| -------------------------- | ---------------------------------------------------------------------------- |
| `kind`                     | `statement` or `sms` (migration `20261210110000_learned_sms_formats.sql`)    |
| `layout_key`               | sha256 of the file type, separator and normalised header                     |
| `bank_code`                | the institution of the account it was learned for, once that account is gone |
| `account_id`               | that account: its institution names later files' bank (never their routing)  |
| `template`                 | the resolved template (jsonb, layout only); for a refusal, see below         |
| `template_schema`          | `1`                                                                          |
| `status`                   | `active`, `rejected` (failed when learned), `retired` (replaced)             |
| `failure`                  | the check that refused it                                                    |
| `call_id`                  | the `ai_calls` row of the learning call                                      |
| `prompt_version`           | `format-1`                                                                   |
| `uses`, `last_used_at`     | how often code read with it                                                  |
| `created_at`, `retired_at` |                                                                              |

- **Owner-only RLS**, composite `(owner_id, id)` foreign keys (D-003), insert and select for `authenticated`, update only of `status`, `uses`, `last_used_at`, `retired_at`. At most one active template per `(owner_id, kind, layout_key)`.
- **No raw content**: no cell values, no file, no SMS text. The original file stays where it is today (`originals`, Storage). **A refusal keeps no heading, label or column** (only its schema and file type), except a refusal the person answers (dates that read two ways, a card's direction): it keeps its layout so the answer needs no second call, and is replaced by one that keeps none once answered, or at the person's next learning after 30 minutes. The person may delete only rejected rows, for that replacement.
- **The bank follows the account**: a later file read by a template is filed under its account's institution now, so changing an account's bank moves the template's files with it.
- **Start over** wipes it (an owner table, listed in the reset), **account deletion** cascades it.
- **Versioning and invalidation**: a bank that changes its labels produces a header no template matches, so the file is unknown again and is offered for learning (when on). A bank that keeps its labels but changes what a column means fails validation: the import is held, the person sees the row, and the upload offers to learn the layout again, which retires the old template. A change to the template's shape bumps `template_schema`; code reads only schemas it knows, so an old row is unknown, never misread.

## 4. Validation (`packages/core/src/formats/validate.ts`)

Run on what Apply produced, for every learned file, before `importStatement` sees it. Then `importStatement` runs its own self-check and reconciliation as for any plug-in. Each rule has a code; the first failure wins, with the exact row where there is one.

| Code              | Rule                                                                                                                                                                                                                                                                             |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `orientation`     | Decided before the rest (§3.2): a model guess whose direction disagrees with what code proved is held; a person's answer is used.                                                                                                                                                |
| `card_direction`  | A card whose unmarked balances can't say which way they point: held with the question, once per layout (§3.2).                                                                                                                                                                   |
| `no_rows`         | At least one transaction row.                                                                                                                                                                                                                                                    |
| `unread_row`      | **Row count**: every row of the table that carries an amount was read as a transaction or as a printed opening or closing line. A row with an amount but no readable date is never skipped, and a dated payment after an end marker (`Total for page 1`) is held, never dropped. |
| `bad_date`        | Every date is a real calendar date, none after today in the owner's time zone.                                                                                                                                                                                                   |
| `ambiguous_dates` | Exactly one supported date format reads every date, or the person said which (§8.1).                                                                                                                                                                                             |
| `date_order`      | Dates follow the template's order (non-decreasing once read oldest first).                                                                                                                                                                                                       |
| `outside_period`  | When the file prints its period, every row is inside it.                                                                                                                                                                                                                         |
| `unverifiable`    | **The signs can be proven**: the file prints a running balance; or it prints an opening and a closing balance and money in does not equal money out (a net of zero reads the same with in and out swapped). Otherwise nothing is imported.                                       |
| `balance_chain`   | **Running balance**: opening + each row's amount equals that row's printed balance, row by row (the existing `selfCheck`, so the person sees the row, expected, printed and difference).                                                                                         |
| `closing`         | **Opening + Σ movements = closing**, exactly, when both are printed or derived.                                                                                                                                                                                                  |
| `totals`          | **Summary totals**: Σ money out equals the printed total out and Σ money in the printed total in, when printed.                                                                                                                                                                  |
| `no_movement`     | At least one row moves money (a column of zeros is not a mapping).                                                                                                                                                                                                               |
| `currency`        | The currency is an ISO code and the account's (`importStatement` holds `currency_mismatch` as today).                                                                                                                                                                            |

There is no duplicate-row rule: a true duplicate already breaks the running balance, so such a rule could only refuse real repeats (out, back and out again on one day).

**Show the mismatch and ask** reuses the held-import flow ("held with the exact row and difference"): `status: 'held'`, `heldReason: { kind: 'format_check_failed', check, message, line }` and, for `balance_chain` and `closing`, the existing `selfCheck` failure with the row, expected, printed and difference. The web shows it like every held import and, while learning is on, offers "Choose the file again to learn its layout" beside "Import another file" (§8.1). Installed iPhone builds decode an unknown held kind and show its `message`.

## 5. Confidence for SMS

A low-confidence reading is held, never guessed, and nothing is written for it until the person answers:

- **When reading**: a message a learned wording matches but whose amount, date or account does not read is held (`parse.error` `learned_unsure`, `held.reason` `read`).
- **When learning**: a wording refused as unsure, as not fitting its slots, or as not reading its own example holds that example (`held.reason` `wording`) and asks about it when its slots read an amount. A clean "not a transaction" (no kind, no slots) leaves the message as stored and not offered again (bank notices and offers are not asked about); an answer that contradicts itself is asked when its slots read an amount. **The amount is what moved:** a wording whose balance is marked before its amount, whose words just before its amount name a balance (`Avl Bal`), or that leaves a money figure over once its account, date, time, amount and balance are read past (counted on the real message, however printed: `LKR 2500.00`, `LKR 2,500`, `LKR2500`) is never saved, and no question is asked with its amount, since every option would carry a guess; a message that also prints a fee is therefore never learned, and so is one with a reference right before the amount's currency (`Ref 000111 LKR 5,000.00`). A refused wording's facts are read by the answer's kind when the bank's words say its direction, else by the kind the words give (it decides card or account), and its question carries a withdrawal only when its words name one.
- **The question** (`sms_unsure`, core `smsUnsureQuestion`): one single in the review queue, which installed iPhone builds show and answer by option id. Prompt "A bank text said Rs 1,250.00 on <account>. What was it?", detail who sent it and when and why it is asked, `amount` set, `urgent` false, no transaction. Options, ids fixed when asked: "Rs 1,250.00 out of <account>" (`sms_out`) and "… into <account>" (`sms_in`) for every one of the person's live bank accounts and cards, the likely one first (the account the message names, else the sender's) in the likely direction first (the template's kind, or the bank's own words for a refused wording), then "Not a payment" (`sms_dismiss`). None is rulable, so a full swipe never answers it; installed iPhone builds still reveal the leading option on a partial swipe, which a tap answers like its button. The likely account in the likely direction is the best guess; with no likely account, or no direction (a refund's words say both ways), there is none (`bestOptionId` is an id no option has: installed builds cannot decode null). No "Something else". **Not asked:** a message with no readable amount, or whose amount would be a guess (above), stays unread: listed under Capture → Bank SMS, counted by Capture health, offered to learn again, with what was unsure added to its record.
- **The answer** posts the message once through the normal SMS path (the bank feed's join and hold included) on the chosen account, for the amount and day it was asked with (`formats.answerUnsureSms`); "Not a payment" posts nothing. A second answer is the usual already-answered refusal, and the message's own lock makes a stale answer change nothing. Teaching the wording its direction from the answer is not built.
- A card or account the message names that matches none of the person's accounts, from a plug-in bank, is the existing `route_account` question, as today.

## 6. Limits

No new path around any of them. Learning a statement layout is `ai_calls.kind = 'statement_format'` and an SMS wording `sms_format`, so their spend is attributable in the project-wide reservations; one rate counts both.

1. **The switch** (§2.5): off means nothing is read, offered, built or sent.
2. **Consent and the gate**: `requireAiGate` (the person's AI switch, `consentCounts` against the current disclosure, not the demo, a model configured, Nett's global switch, the cap).
3. **The rate**: at most `FORMAT_LEARNING.learnsPerDay` (10, proposed) learning calls per person in any 24 hours, counted from `ai_calls` and the project-wide reservations under the per-owner rate lock, calls in flight included (as Explain, D-122).
4. **Reserve before the call**: the call's `ai_calls` row is inserted in flight, then `nett.ai_reserve_budget` reserves the ceiling against the USD 5 daily cap and re-checks consent, before any byte is sent.
5. **The cap and the latch**: settlement through `nett.ai_settle_call` books the spend and latches the global switch at the cap, as for every call.
6. **Lost calls**: a timeout or a network failure that may have reached OpenAI settles with an estimated cost (the reserved ceiling), exactly as Explain does.
7. **No transaction around the call**: one short transaction to check and reserve, the call with no connection held, one to settle, one to save and import.

## 7. Files in both runtimes

| Format                | How it is read                                                                                                                                                  | Node (web) | Deno (functions)                   |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | ---------------------------------- |
| CSV (`,` `;` tab)     | Nett's RFC 4180 reader (`parseCsv`), the delimiter detected from the first lines                                                                                | yes        | yes                                |
| XLSX / ODS            | SheetJS from bytes, after `checkZip` (as Sampath); hidden sheets left out; parsed once per import (while learning is on, the upload's offer reads it once more) | yes        | yes                                |
| PDF with a text layer | a later change, proposed: `unpdf` (PDF.js built for serverless runtimes, no `node:*`, no worker), a new dependency for its own review                           | yes        | yes (npm specifier, as `postgres`) |
| Scanned PDF, photo    | not readable without OCR; no OCR runs in both runtimes within the function limits (§2.4)                                                                        | —          | —                                  |
| Legacy `.xls`         | refused, as today                                                                                                                                               | —          | —                                  |

`core/formats/read.ts` is where the PDF reader joins; today a PDF is refused there, so a PDF of an unknown bank fails exactly as before.

Learning runs where the web runs (Node): it needs the model and the person's answers in one place. The MCP and app API import paths read saved templates (deterministic) in both runtimes, and the app API already takes the account a file is for; learning from the app is a later, additive route.

## 8. The flows

### 8.1 A statement

1. `importStatement` (one transaction, as today): plug-ins, then saved templates. A template that matches and validates is imported like a plug-in's file (`bank_code` from the template's account, `format` `learned-<container>-v1`, rows classified by the generic classifier). A template that matches but fails validation holds `format_check_failed`. None matches: `failed`, `unsupported`, today's words.
2. **A file that names no account** (a learned layout without an account number) is never routed to the account its layout was learned for: two accounts at one bank share a layout. It is held `account_not_named` (installed apps show its words), and the web asks which account it is for and imports the same file into the chosen one. The app API already accepts the chosen `accountId`.
3. **While learning is on for this person**, an upload that nothing reads cleanly comes back as an offer instead of a failed or held import: learn this layout (nothing reads it), or learn it again (a saved layout reads it but fails a check). The offer says what goes to OpenAI in the disclosure's own words and asks which account the file is for. **Learning this format…** runs `formats.learnStatementFormat` (§6.7).
4. Learn → resolve → decide the orientation → apply to the whole real file → validate. Pass: the template is saved `active` and the file is imported in the same transaction. Fail: the refusal is kept (no layout), and the import is held `format_check_failed` with the exact row and difference. **Dates that read two ways** come back to the person as "day first or month first?", and **a card whose balances can't say** as "Is Rs 2,750.00 what you owe on this card?"; each answer applies the layout kept for it, with no second call, and code still checks every row.
5. **An answered hold disappears.** Asking which account, which date order, or whether a card's balance is owed holds the first attempt; the answer reconciles the same file. Every read for people (the web's lists, `getImportStatus`, the app API) hides a held import that a later reconcile of the same file took over, and reading it by id answers with that reconciled import. This holds for every import, plug-in banks' holds included and with learning off, and Start over counts such a file once.

### 8.2 An SMS

1. **One form for every sender** (`normalizeSender`, `packages/core/src/sender.ts`, pinned by `sender-vectors.ts` and the shared `packages/core/fixtures/sender-vectors.json`): trimmed, upper-cased, spaces, dashes, dots and brackets dropped, and a Sri Lankan number written `+94` and its nine digits. Plug-in matching, binding, ingest and the app API compare and store only this form.
2. **Which bank** (ARCHITECTURE §5.1 step 3), with one more door: a sender the person **bound** to one of their bank accounts or cards (`nett.sms_senders`; web: Capture → Bank SMS; app API: `GET`/`POST /v1/sms-senders`, `DELETE /v1/sms-senders/{sender}`). A bank Nett has no plug-in for has no known sender, so the person's word is the only safe one; a number is accepted only that way (D-132 on D-048). A plug-in bank's sender cannot be bound, and binding is refused in the shared demo. Every other unknown sender is still dropped unstored, and a one-time code is dropped before anything, whoever sent it, before any lookup. From a bound sender, what D-132 lists is dropped unstored as `security` and counted per phone on Capture health (`securityDroppedCount`; the endpoint's own `isOtp` drops are `otp`, uncounted). In short: a code standing alone wherever a do-not-share footer was read past; words that ask for a number the message prints (strong ones such as `expires`, `to approve` or `do not share` anywhere, weak ones such as `use`, `valid` or `will be` only in that number's sentence; a do-not-share instruction in any number's sentence); with no footer, a bare 4-to-8-digit number and no past-tense money word beside the amount; and a message about codes, passwords, sign-ins, devices, verification or a blocked card. **The loose-code check** reads 4 to 8 digits in any script as a code, in one word or in groups in one clause, but never a date by its day and month, a time in range, a card, account or phone number glued to its mask or label, or the one number right after an account, card or reference label or identifier label in its clause. D-132 has the full word lists, the labels and their costs, and the corpus (core `sms-filter.corpus.test.ts`) pins every shape (engineering calls the owner may override).
3. **Read**: the plug-in first, then the person's learned wordings for that sender, deterministically. A sure reading goes on exactly as a plug-in's does: to the account its digits name, else the bound account; then the bank feed's join and hold (D-128), planning and writing. An unsure one is held (§5).
4. **Not read**: stored as today (`ignored`, its shape counted by Capture health).
5. **Learning** (`formats.learnSmsFormat`, off until the disclosure is approved): from one such stored message of a sender the person bound, outside any transaction around the call. The filter and the mask first, then the gate, the shared learning rate (`ai_calls.kind = 'sms_format'`), the reserved spend, the call, settlement, the checks of §3.3, and one transaction that saves the wording and processes the message by it, or holds it (§5).
6. **The phone, not built yet**: the Shortcut and the native app's Save to Nett both stop any text that does not match a plug-in bank's alert pattern ("Not a bank alert"), so no text from a bank without a plug-in reaches Nett today. Binding, reading, learning and questions work for any bank on the server; texts arrive only once an iPhone release sends a bound sender's texts past the phone's alert-pattern gate (never past its code check), using `GET /v1/sms-senders`. "SMS from any bank" needs that release (the iPhone owner's).
7. **The catalog** may list a bank's own SMS sender ids (`smsSenders`, optional, none ships yet): only ids the bank confirms, owner-verified.

## 9. Owner questions

1. **Template sharing.** Per person (built), or shared across people for the same bank layout? Recommendation: per person now; share only templates promoted into code by review.
2. **The disclosure draft.** `AI_DISCLOSURE_FORMATS_DRAFT` (its learning sentences are `LEARNING_SENT`): approve, or change it? It sends less than the earlier draft proposed: PDF text and SMS amounts are masked too, and month and day names with them.
3. **Photos and scanned PDFs.** Every such upload would send the real page, every time. Build it with a one-line "this page goes to OpenAI" confirmation per upload and its own disclosure version, or not at all? Recommendation: build it with the per-upload confirmation.
4. **The rate.** 10 learning calls per person per day, statements and SMS together.
5. **Forwarding bound senders' texts** (required for SMS from any bank, §8.2 step 6). The native app's Save to Nett first, then a new signed Shortcut? Recommendation: Save to Nett in the next iPhone release, the Shortcut with the next signed one.
6. **Verified sender ids per bank.** Fill the catalog's `smsSenders` as banks confirm them, owner-verified, so no one has to type theirs? Recommendation: yes, never from guesses.

## 10. Codes from a bound sender: three ways (design note, not decided)

Nothing here is built. D-132 carries it as a draft for the owner. The iPhone release that sends bound senders' texts (§8.2 step 6) waits for the choice and for the fixes every way needs (§10.5). Sampath's own alerts are fixed on their own (D-139): Sampath stays a plug-in route under every way. Counts are from the corpus (core `sms-filter.corpus.test.ts`, 172 rows).

**For the owner, in what a person sees.** A bank without a plug-in sends its alerts with a do-not-share footer in one of two kinds of shape: **the one shape the phone lets through** (`LKR 5,000.00 debited from A/C XXXX0001 … Never share your OTP.`: `isOtp`'s exception), and **every other footed shape** (a bank name or greeting first, a card alert, a footer naming the PIN too), which the phone stops as a code before it is sent.

- **(a) Keep the regex check.** The shape the phone lets through: booked, as today, and each code shape found in one stays saved until a new rule drops it. Other footed shapes: stopped on the phone until an app release runs the check there; then booked, and every new code shape needs a rule and an app release.
- **(b) Read past no footer.** The shape the phone lets through: booked, as today; the bound route still runs D-132's code-shape rules on it, so only a code those rules miss is saved, the same as (a) today. Other footed shapes: stopped on the phone, as today; Nett never sees them, so nothing counts them.
- **(c) A learned wording decides, held masked until then.** The shape the phone lets through: each alert becomes a one-tap question on the web and on installed iPhones ("A bank text said Rs 5,000.00 on <account>. What was it?"), and no code is kept. Other footed shapes: stopped on the phone, as today, until the later app release (§10.3) sends a masked copy and then the full text a learned wording reads.

**Where it stands.**

- The phone (the Shortcut, and Save to Nett, which runs the same patterns) and the ingest endpoint run `isOtp` first, its one exception included: a text that starts `<currency> <amount> debited|credited from|to A/C|AC|account` and whose only code words are an OTP-only do-not-share footer. So the only footed texts that reach ingest have that shape. Of the 93 rows the bound route keeps, `isOtp` stops 53: reading past their footers counts only once the phone does it too.
- In that shape the filter keeps a code-shaped number on every route: `LKR 5,000.00 debited from A/C XXXX0001` followed by `.000000`, `,000000`, `Ref 000000`, `ID 000000`, `Txn 000000`, `card ending 4321 0930`, `000.000`, `#000000`, `12 05 26`, `A1B2C3` or `XXXX0001(000000)` glued, then `Never share your OTP.` (and `A/C 0001 0000 0000`).
- Several of those shapes are, character for character, alert data the corpus keeps: a date in groups (`On 14 11 26`), a glued reference (`FT26318ABC12`), a time after a card's number, an account in three equal groups. No pattern over the text alone separates them; each fix so far chose a side and opened a neighbour.

### 10.1 (a) Keep the regex check and close the gaps

What it takes, each step costing some real footed alerts (dropped, counted):

- under a footer, a number after `No`, `Txn`, `ID`, `Trace` or `Number` is a code (alerts that print a transaction id or a trace number drop);
- digits joined by `.`, `:` or `/` that read as no date, time or amount are a code; `#` before 5 digits or more is a code (`#1234` stays a card's mask); each digit run inside a punctuated word is judged alone (`XXXX0001.000000`, `XXXX0001(000000)`);
- each conflict above decided: under a footer, a time after a card, three equal groups, a date in groups or a glued reference becomes a code, or stays kept and the code shapes it matches stay with it;
- a footer broken across lines is still a footer; `2026-Nov-14` is a date.

**The iPhone:** a footed alert `isOtp` stops leaves the phone only if the phone runs this check. The app would carry a Swift port of `formats/sms-filter.ts` (NFKC, digit blocks, sentences, labels), held equal to core by the corpus as `SMSFilter.swift` is held to the Shortcut's manifest. The Shortcut can't run it and keeps stopping footed texts. Every later fix is an app release.

**Cost:** no end. It lists what a code looks like, and in free text a code looks like a terminal id, a reference or a date.

### 10.2 (b) No footer read past

A bound sender's text that `isOtp` drops is dropped (`otp`), footer or not. What `isOtp` keeps goes through the rest of D-132 unchanged. The security words (D-132's list of code, sign-in, device, verification and blocked-card words, plus its asking words) run on every route, read past beside money that moved as today.

- **Bound route:** 53 of the 93 kept rows drop. Each is a footed alert outside `isOtp`'s exception: a bank name or greeting before the amount (`Lanka Sample Bank: …`, `Dear Customer, …`), `Your A/C … has been credited`, a card alert (`Your card ending 4321 was used …`), or a footer that lists more than the OTP (`OTP/PIN`, `PIN or OTP`, `password, PIN and OTP`). All 53 are synthetic shapes. Of the two banks with documented formats (`docs/bank-formats.md`), none of ComBank's 7 alert samples drops (it prints no footer on its alerts; the one footed ComBank row in the corpus is among the 53), and none of Sampath's 5 does (its footed alerts are `isOtp`'s exception shape, and its own sender is a plug-in's).
- **A plug-in bank's sender:** none of its samples drops. Of the 30 corpus rows a plug-in bank's sender stores today and the bound route drops, (b)'s words drop 18: D-132's security list (alert words read past beside money that moved) and its asking words (`asksForNumber`), on the text without its footer. They are the approval codes that ask for something (valid for minutes, that expires, to confirm, to use, to be used, received), an authorisation code for a purchase to come, the request received earlier (two rows), an auth code asked for, `Auth code 123456.`, `Approval Code: 123456.`, `Authorization code A1B2C3.`, `PIN verified.` and `Verified by Visa.` with no money moved, `Use ID 000000 to approve …`, `Reply YES 000000 to approve …` and `000000 for LKR 5,000.00 … Expiring in 3 minutes.`. The other 12 drop on the bound route only by its code-shape rules, which (b) doesn't run on other routes: four footed (Sampath's three samples with their ids, and a forgiven shape with a code) and eight code texts with no footer (`000000 is for your … transfer`, `Enter 000000 …`, `Approve … with 000000`, a TAN, a token, an mPIN, a key, `000 000 is for …`), which a plug-in bank's sender still keeps under (b), stored with every digit masked because its plug-in can't read them (D-139), so no code is kept.

**What it leaves:** on the bound route, the code-shaped numbers in `isOtp`'s exception shape stay stored, as on main, where a bound sender's text is stored as it came; a plug-in bank's sender stores a text its plug-in can't read with every digit masked (D-139). Closing them means narrowing the exception Sampath's alerts rely on, and a Shortcut release.

**The iPhone:** no pattern change. Send bound senders' texts past the alert-pattern gate with today's code check (§8.2 step 6). The server never sees what the phone stops, so counting those drops needs the phone to report them per bound sender (a count, no text); the security count (`securityDroppedCount`) shows on the web only.

**Cost:** a bank without a plug-in whose alerts carry a footer in any other shape is silent: statements only, and nothing to learn from.

### 10.3 (c) A learned wording decides; held masked until then

1. The floor is unchanged in the first step (`isOtp` on the phone and at the endpoint; a code is dropped first, whoever sent it), and so are D-132's rules for a text with no footer.
2. **Held masked.** A footed text from a bound sender that no wording reads is held, never dropped, when its opening (`<currency> <amount> debited|credited from|to A/C …`) gives the amount and the direction, read before anything is masked, with its stamp read as D-139 reads Sampath's: in Sri Lanka time, the last date and time standing on their own within the alert's own text (which, on the bound route, ends at its do-not-share footer, or where an alert of the same opening shape, or a ComBank alert, pasted after it begins), and a stamp more than 10 minutes after the text arrived does not set the question's day (the arrival's does). The opening reads only a known currency (or `Rs.`) and an amount with two decimals. Its text is stored with every digit masked (`maskValues`) but that figure (`LKR 5,000.00`), as D-139 does for Sampath: it is money, and it is the question's own amount. It is asked as the `sms_unsure` question of §5 with that amount, direction and day, which installed iPhones already show and answer by option id; the answer posts the question's own amount and day, so nothing needs the real text. A footed text whose opening does not read (a lakh-grouped amount, three letters that are no currency, a password-only footer `isOtp` doesn't stop) is stored with every digit masked, unread and counted by Capture health. The bound senders' unread list shows it once learning is on, with no offer to learn from it until rule 5.
3. **Every lookup on the masked text.** The stored fingerprint (`smsFingerprintSource`), the nearby-text check (`sameTextNearby`), the delivery id's check (`sameDelivery`) and the text lock all take the masked text, not the real one: a hash over the real text, with the rest of the message known, gives a 6-digit code back in at most 10^6 tries. Two held texts of one masked shape and one amount are told apart by the moment their openings stamp, as printed (`parse.stampedAt`), even a stamp too far ahead to set the question's day, so a slow phone's retry is still one message: alerts stamped `14:14:01` and `14:20:33` are two messages, while the same text sent again is one. When the later text prints no stamp that reads, the nearby check matches the earlier one of the same masked text within the retry window (15 minutes): the second is taken for a retry.
4. **Order:** a code for every sender, then the bound sender's asking words and security words (dropped, counted), then held masked. The footed loose-code check (D-132) no longer runs: masking keeps every digit out, and it is what drops a terminal id today.
5. **Once wordings can read footed texts** (the second step): a wording types every number in a footed text (amount, currency, account, date, time, a balance read as money, and a new `reference` slot read only at the shape it was learned: `40000001` reads 8 digits, never 6). Its literal wording has no `#` wildcard, and a 4-to-8-digit number standing alone in a merchant or other slot is a code. A wording learned from a masked text is checked on its first real reading (§3.3's "sure reading of the real message" moves there).

**Held, specified:**

- **Retention:** a held row is an original like any other and follows their retention; nothing waits on a wording.
- **Audit and the endpoint's answer:** the outcome is `unrouted`, and the record is the same hold a learned wording's unsure reading makes (`learned_unsure`, §5), so the existing answer path takes it. It keeps the existing reason (`held.reason` `read`, whose question says "Nett couldn't read all of it") with a detail of its own (`footed_not_read`), as D-139 does with `alert_not_exact`: a new reason would need question copy of its own. `parse.masked` and `parse.stampedAt` stay through every later status, an answer included. The endpoint answers `accepted`, which the phone shows as "Saved to Nett".
- **Counts:** a held text is a question, so it shows on the web and on installed iPhones alike, and it counts among Capture health's unread (`parse.result` `unrecognised`), as D-139's do. Only `unrecognisedCount` shows on both today; `securityDroppedCount` is web-only.
- **Learning:** a masked row can't be learned from in the first step, since learning resolves a wording against the stored text. That needs rule 5.

It closes every code-shaped number in a footed text from a bound sender, whatever its shape, since no digit of it is kept. A wording learned later says which number is which, so the conflicts above go away, and a Sampath-style POS alert with its terminal id (dropped from a bound sender today) becomes readable. What a wording can never catch is a code a bank prints in a typed slot of an alert wording, word for word, at that slot's learned shape: the trust a plug-in parser already has.

**The iPhone:**

- **First step: nothing new.** The phone sends what `isOtp` keeps, and the server holds a footed text masked and asks it, so the forwarding release needs no new pattern (it still waits for §10.5).
- **Second step, for the footed shapes `isOtp` stops (the 53 rows above):** the app sends a masked copy (no digit leaves the phone) of a bound sender's text that its code check stops only for its footer (`CODE_FOOTER_SOURCE` joins the manifest, a new version). It fetches each bound sender's active wordings (`GET /v1/sms-senders` gains their patterns, in the ICU/JavaScript subset the Shortcut uses) and sends a footed text in full only when one reads it end to end.
- **The second step changes the floor.** Both the masked copies and those full texts fail `isOtp` (masking breaks the exception's digits, and the 53 are `isOtp` texts by definition), so the endpoint's `isOtp` would drop them. It needs a route-aware check at the endpoint: `isOtp` still for every other sender, a bound sender's footed text let through to ingest's own checks.
- The Shortcut keeps stopping footed texts.

**Costs:**

- a held footed alert is booked only when the person answers it (the statement fills in what is never answered);
- each later wording costs one learning call, and nothing is learned until the owner approves the disclosure (§2.5);
- a bank that rewords its alerts is held until learned again;
- the build above.

### 10.4 Recommendation: (c), in steps

1. **First, server only:** (b) for what `isOtp` drops; held masked (rules 2 to 4) for the footed texts it keeps from a bound sender; the security words on every route. It keeps codes out of storage, makes an unsure reading a hold or a question installed iPhones show, keeps the web and the iPhone alike, and changes nothing on the phone. Its cost against today: such an alert, which main books, is asked instead.
2. **When held footed alerts show a bank's wording worth learning:** rule 5, then the iPhone's masked copy and wording match, with the route-aware endpoint check.

Not (a): it has no end, and once the phone runs it every fix is an app release. Not (b) alone: it leaves the exception shape's code-shaped numbers stored, and a bank whose alerts carry a footer silent, with no way back.

### 10.5 Under every way

**The iPhone forwarding release waits for these too.** With no footer, D-132's regex rules decide, and these code shapes are still stored from a bound sender under every way:

- `LKR 5,000.00 debited from A/C XXXX0001. Secret 000000`
- `… debited from A/C XXXX0001 pending approval 000000`
- the Sinhala and Tamil one-time-password words before `000000` after an alert. These belong in `isOtp` under every way: a Shortcut release and an app release (the phone runs the same patterns);
- `LKR 5,000.00 purchase at SAMPLE STORE. ID 000000.`
- `LKR 5,000.00 spent at SAMPLE STORE. 000000`
- `000.000 for LKR 5,000.00 …` and `#000000 for LKR 5,000.00 …`
- `Card ending 4321 0930 for LKR 5,000.00 at SAMPLE STORE`

**And these real alerts with no footer drop** (dropped, counted) and should be kept:

- a do-not-share instruction about card details ("Do not share your card details") drops an alert that prints a transaction id, a trace number or a terminal id anywhere, or the card's own number in the same sentence;
- `A/C No`, `Card No`, `Acct No` and `Account Number` read as identifier labels, not the account's own, and so does `Cheque No`: a weak asking word in their sentence drops the alert (`LKR 1,250.00 will be credited to A/C No 0001 …`, `Cheque No 000123 … will be realized …`);
- the money words beside the amount are English and past tense only, so a bare number beside `Dr`/`Cr`, `payment … successful`, `executed` or `declined`, and in Sinhala and Tamil alerts, drops: `Standing Order 000123 … executed …`, `SLIPS CR … 26112026`, a declined alert with its terminal id, `Cash deposit … at Branch 0123`, `Payment … successful. Inquiries call 1975.`, and a US date (`Payment of LKR 1,250.00 … on Nov 14, 2026.`).

Further shapes land in the corpus with the implementation of the chosen way.
