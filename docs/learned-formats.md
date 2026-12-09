# Learned formats: statements and SMS from any bank (design)

Nett reads ComBank and Sampath with hand-written plug-ins (ARCHITECTURE §4). Every other bank is manual today. This design lets AI learn a bank's statement layout or SMS wording **once**, as a template, and lets code read every later file or message in that format deterministically, without AI. The decision is [D-131](DECISIONS.md#d-131-learned-formats-ai-proposes-a-template-code-reads-and-checks-every-file).

The model sends nothing until the owner approves a new disclosure (§2.4). Until then the code is complete, tested with recorded synthetic model answers, and switched off.

Contents: §1 the engine · §2 what is sent · §3 templates and storage · §4 validation · §5 SMS confidence · §6 limits · §7 files and runtimes · §8 the flows · §9 owner questions.

## 1. One engine: learn, apply, check, then the existing pipeline

| Step         | Who               | Input                                       | Output                                     |
| ------------ | ----------------- | ------------------------------------------- | ------------------------------------------ |
| **Learn**    | the model, once   | a minimised example (§2)                    | a template proposal (strict schema)        |
| **Resolve**  | code              | the proposal and the real file              | a template, or a refusal                   |
| **Apply**    | code, every time  | a saved template and a file or message      | a `ParsedStatement` or a `ParsedSms`       |
| **Validate** | code, every time  | what Apply produced, and the file           | pass, or the exact mismatch (§4)           |
| **Write**    | the existing code | a validated `ParsedStatement` / `ParsedSms` | `importStatement` / `ingestSms`, unchanged |

1. **The model never produces ledger rows.** It answers which column holds the date, which holds money out, where the opening balance is printed. Code reads every value from the real file with that map.
2. **Everything that depends on a digit is decided by code.** The model sees no digits (§2), so it cannot choose a date order, a decimal mark or an amount. Code infers the date format and checks the amounts from the real file (§3.2).
3. **Nothing reaches the ledger unless validation passes** (§4). A template that fails validation on the file it was learned from is never saved as active, and the file is held with the exact row and difference (§8.1).
4. **The fast paths stay.** Detection order: the registered plug-ins (ComBank, Sampath, any added later), then the person's saved templates, then learning (only when switched on), then today's honest "Nett can't read this bank's files yet".
5. **A repeat never calls the model.** A file whose header row matches a saved template, or an SMS from a learned sender that matches its template, is read by code alone.

## 2. What is sent, minimised

Pinned by type in `packages/server/src/contracts-formats.ts` (`StatementLayoutRequest`, `SmsTemplateRequest`). A type test fails when a field is added. A new field needs a new disclosure version.

### 2.1 Spreadsheets and CSV (`StatementLayoutRequest`)

- **The rows above the table** (at most 10) **and its header row**, then **the first 8 data rows**, as text cells, at most 12 columns, each cut to 60 characters.
- **Every digit is replaced by `#`, shape-preserving**: `03/12/2026` is `##/##/####`, `-1,250.00` is `-#,###.##`, `8000000001` is `##########`. Signs, separators, currency codes, `DR`/`CR` and letters stay, so the layout is learnable. No amount, balance, date, account number or reference leaves Nett.
- **The owner's name words are removed** (the scrubber's `nameTokens`, as for category descriptors), from every cell.
- What stays: labels (`Opening Balance`, `Debit`), and the descriptions of those 8 rows, which can contain merchants and names (`TRANSFER TO K PERERA`). The disclosure says so.
- The container (`csv`, `xlsx`, `pdf_text`). Nothing else: no file name, no account, no bank chosen by the person, no history.

### 2.2 PDF statements with a text layer (PR 3)

The same request as §2.1, built from the PDF's text layer (§7). **Digits are masked exactly as in a spreadsheet**, so a text PDF sends no more than a CSV does, and the drafted disclosure already covers it. This is stricter than Q108's draft, which proposed sending PDF pages as images. Not in PR 1: it needs a PDF reader in both runtimes (§7), which comes with photos in PR 3.

### 2.3 SMS (`SmsTemplateRequest`, PR 2)

- **One example**: a message Nett stored from one of the person's banks (a plug-in bank's sender, or a sender the person bound, §8.2) and could not read. Learning is asked for that one message; the next in the same wording is read by code.
- **One-time codes and security messages are dropped first** (`isOtp`, hardened in PR 2, and a security-message filter): they never reach the request builder, so they cannot reach the port. A test asserts the port is never called for them.
- **Every digit is replaced by `#`**, as in §2.1. Account and card numbers, amounts, balances, dates and references all lose their digits. The brief allowed keeping a card's last 4; masking them too costs nothing (the template learns the slot, code reads the real digits) and sends less.
- The sender id (`SAMPLEBNK`), as the bank set it. Never the phone number of a person: number-shaped senders are dropped before this step (ARCHITECTURE §5.1).

### 2.4 Photos and scanned PDFs (PR 3, proposed)

A photo or a scanned PDF has no text to mask. The page image is the only way to read it, and it carries real amounts, balances, the name and address as printed. It is also the only case without a deterministic repeat: without OCR in both runtimes (§7), **every** such upload would need the model to transcribe the page into a table, which code then applies a template to and validates (the balance chain catches a misread digit). That is a different promise (real contents, every time), so it is PR 3 and owner question 3 (§9).

### 2.5 The gate stays shut until the owner approves the words

The approved disclosure (`AI_DISCLOSURE`, version `2026-12-09`) promises Nett never sends "balances, raw bank messages". Masked examples still are bank messages and statement rows, so:

- **The switch** is `FORMAT_LEARNING.enabled` (`packages/server/src/formats/config.ts`), **false**.
- **It cannot turn on by itself.** `formatLearningOn()` is true only when the switch is on **and** the current `AI_DISCLOSURE` is approved **and** its version is the one written for learned formats (`AI_DISCLOSURE_FORMATS_DRAFT.version`, minus `-draft`, once approved). Flipping the boolean alone does nothing. A unit test holds this.
- **The draft** is `AI_DISCLOSURE_FORMATS_DRAFT` in `packages/core/src/ai-disclosure.ts` (`approved: false`). It describes exactly what §2.1–2.3 send. It is not exported to the iPhone app and is not shown to anyone until it is approved and becomes `AI_DISCLOSURE`; people then agree again, as for any new version (docs/ai.md §8).
- **Off means today.** An unknown statement is `failed` with `unsupported` and today's words ("This file is not a statement Nett can read yet."); the app API's frozen fixture for an unreadable file is unchanged. An unknown SMS is handled exactly as today. No model call is made, and no request is built.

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
balance          column | null, and whether it prints what is owed (cards)
order            oldest first | newest first
labels           opening, closing, total money out, total money in, account number, currency
currency         printed as a code under a label, or fixed (the account's)
endMarkers       labels that end the table ('Total', 'Closing balance')
```

- **Resolving a proposal**: every column number must name a filled cell of the header row the model points at, and that row must hold labels, not data (no run of four digits). Each column has one meaning. Labels and end markers must be words the sample prints at the start of a cell, at most 60 characters, with no digit or `#` (a template stores layout, never data). Markers (`DR`, `CR`) must be one to eight letters, different for each direction. Unknown keys, a missing field, or a combination that does not make sense (debit and credit the same column) refuse the proposal (`invalid_template`), and nothing is saved.
- **Code infers the rest from the real file**: the date format (the one format among the supported ones that reads every date cell and gives an order consistent with `order`; two that both fit, as with `03/04` either way, is `ambiguous_dates`, never a guess); and the amounts (`parseAmount`, numeric cells as Sampath reads them).
- **Finding it again**: a file matches a template when one of its first 60 rows equals the template's `header` exactly. The first saved template that matches is applied. A matching template whose file then fails validation holds the import (§4); it never falls through to another reading.

### 3.3 The SMS template (`SmsTemplate`, `packages/core/src/formats/sms.ts`)

Per sender: the example's wording cut into literal pieces and typed slots (`amount`, `currency`, `account`, `merchant`, `date`, `time`, `balance`, `other`), the kind (`card_purchase`, `atm_withdrawal`, `account_credit`, `transfer_out`, `declined`), compiled by code into one anchored regular expression. The model answers which kind it is and copies each slot's text from the masked example; code finds every slot in order and keeps the wording between them. Refused (never saved active):

- **The slots a kind needs**: exactly one amount; an account for everything but a decline; a merchant for a purchase or a decline; a time only with a date; no free-text slot pressed against another.
- **Wording of its own**: at least 8 letters outside the slots, so a template cannot match anything.
- **The bank's own words agree with the direction.** A single message has no running balance, so its wording proves its sign: a purchase, withdrawal or transfer out must say so (`debited`, `used`, `paid`, `withdrawal`, …) and must not say money came in (`credited`, `received`, `deposit`, …); a credit the reverse; a decline must say `declined`, `failed`, `insufficient`. A model that learned a purchase as money in, whatever told it to, is refused here.
- **A date that reads one way near the day it arrived** (within 3 days), so `03/04/26` is never guessed.
- **A sure reading of the real message** it was learned from (amount, account, date).

A `#` in the wording reads a digit or a `#` the bank printed (`ending #4321`), so the mask never breaks a match.

### 3.4 Storage (`nett.learned_formats`, migration `20261210100000_learned_formats.sql`)

| Column                     | Meaning                                                                     |
| -------------------------- | --------------------------------------------------------------------------- |
| `kind`                     | `statement` (PR 2 adds `sms`)                                               |
| `layout_key`               | sha256 of the normalised header (statement) or the sender and wording (SMS) |
| `bank_code`                | the institution of the account it was learned for                           |
| `account_id`               | that account; used only when a later file names no account (§8.1)           |
| `template`                 | the resolved template (jsonb, layout only)                                  |
| `template_schema`          | `1`                                                                         |
| `status`                   | `active`, `rejected` (failed validation when learned), `retired` (replaced) |
| `failure`                  | the validation code when rejected                                           |
| `call_id`                  | the `ai_calls` row of the learning call                                     |
| `prompt_version`           | `format-1`                                                                  |
| `uses`, `last_used_at`     | how often code read with it                                                 |
| `created_at`, `retired_at` |                                                                             |

- **Owner-only RLS**, composite `(owner_id, id)` foreign keys (D-003), insert and select for `authenticated`, update only of `status`, `uses`, `last_used_at`, `retired_at`. At most one active template per `(owner_id, kind, layout_key)`.
- **No raw content**: no cell values, no file, no SMS text. The original file stays where it is today (`originals`, Storage).
- **Start over** wipes it (an owner table, listed in the reset), **account deletion** cascades it.
- **Versioning and invalidation**: a bank that changes its labels produces a header no template matches, so the file is unknown again and is learned afresh (when on). A bank that keeps its labels but changes what a column means fails validation: the import is held, the person sees the row, and "Learn this layout again" retires the old template and learns a new one. A change to the template's shape bumps `template_schema`; code reads only schemas it knows, so an old row is unknown, never misread.

## 4. Validation (`packages/core/src/formats/validate.ts`)

Run on what Apply produced, for every learned file, before `importStatement` sees it. Then `importStatement` runs its own self-check and reconciliation as for any plug-in. Each rule has a code; the first failure wins, with the exact row where there is one.

| Code              | Rule                                                                                                                                                                                                      |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `no_rows`         | At least one transaction row.                                                                                                                                                                             |
| `unread_row`      | **Row count**: every row of the table that carries an amount was read as a transaction or as a printed opening or closing line. A row with an amount but no readable date is never skipped.               |
| `bad_date`        | Every date is a real calendar date, none after today in the owner's time zone.                                                                                                                            |
| `ambiguous_dates` | Exactly one supported date format reads every date (§3.2).                                                                                                                                                |
| `date_order`      | Dates follow the template's order (non-decreasing once read oldest first).                                                                                                                                |
| `outside_period`  | When the file prints its period, every row is inside it.                                                                                                                                                  |
| `unverifiable`    | **Sign conventions** can be proven: the file prints a running balance, or both an opening and a closing balance, or both totals. Without any of them nothing can check the signs, so nothing is imported. |
| `balance_chain`   | **Running balance**: opening + each row's amount equals that row's printed balance, row by row (the existing `selfCheck`, so the person sees the row, expected, printed and difference).                  |
| `closing`         | **Opening + Σ movements = closing**, exactly, when both are printed or derived.                                                                                                                           |
| `totals`          | **Summary totals**: Σ money out equals the printed total out and Σ money in the printed total in, when printed.                                                                                           |
| `duplicate_row`   | **Duplicates**: with a running balance, no two rows are identical in date, description, amount and balance (a valid chain cannot produce that).                                                           |
| `no_movement`     | At least one row moves money (a column of zeros is not a mapping).                                                                                                                                        |
| `currency`        | The currency is an ISO code and the account's (`importStatement` holds `currency_mismatch` as today).                                                                                                     |

**Show the mismatch and ask** reuses the held-import flow (J9, "held with the exact row and difference"): `status: 'held'`, `heldReason: { kind: 'format_check_failed', check, message }` and, for `balance_chain` and `closing`, the existing `selfCheck` failure with the row, expected, printed and difference. The web shows it like every held import, adds how Nett read the columns, and offers "Learn this layout again" (when learning is on) or adding the payments by hand. Installed iPhone builds decode an unknown held kind and show its `message` (they already do for kinds they don't know).

## 5. Confidence for SMS

Low confidence is a question or a refusal, never a guess:

- **When learning**: no direction, more or less than one amount, no merchant where one is needed, a direction the bank's words contradict, a date that could be two days, or a real message that does not read: the template is refused (`unsure` or `invalid_template`), kept `rejected` for the record, and the message stays as Nett stored it.
- **When reading**: a message the wording matches but whose amount, date or account digits do not read is `unsure`: it is not written, and its record says which (`parse.unsure`). A card or account the message names that matches none of the person's accounts is the existing `route_account` question (it is "unrouted", as for a plug-in's message).
- A new question kind ("Was this money in or out?") is not added: it would change the questions contract installed iPhone builds decode. Owner question 6.

## 6. Limits

No new path around any of them. Learning is `ai_calls.kind = 'format'`.

1. **The switch** (§2.5): off means no request is built.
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
| XLSX / ODS            | SheetJS from bytes, after `checkZip` (as Sampath)                                                                                                               | yes        | yes                                |
| PDF with a text layer | `unpdf` (PDF.js built for serverless runtimes, no `node:*`, no worker): text items with positions, grouped into rows and cut into cells at the header's columns | yes        | yes (npm specifier, as `postgres`) |
| Scanned PDF, photo    | not readable without OCR; no OCR runs in both runtimes within the function limits (PR 3, §2.4)                                                                  | —          | —                                  |
| Legacy `.xls`         | refused, as today                                                                                                                                               | —          | —                                  |

`core/formats/read.ts` is where the PDF reader joins; today a PDF is refused there, so a PDF of an unknown bank fails exactly as before.

Learning runs where the web runs (Node): it needs the model and the person's answers in one place. The MCP and app API import paths read saved templates (deterministic) in both runtimes; learning from them is a later, additive route (the iPhone contract in PR 1's body).

## 8. The flows

### 8.1 A statement

1. `importStatement` (one transaction, as today): plug-ins, then saved templates. A template that matches and validates is imported like a plug-in's file (`bank_code` from the template, `format` `learned-<container>`, rows classified by the generic classifier). A template that matches but fails validation holds `format_check_failed`. None matches: `failed`, `unsupported`, today's words.
2. **Web, when learning is on for this person**: the result screen says Nett hasn't read this layout before and asks which account it is for (the template's bank and, for files that print no account number, the account it routes to). "Learn this layout" shows **Learning this format…** while `formats.learnStatementFormat` runs (§6.7).
3. Learn → resolve → apply to the whole real file → validate. Pass: the template is saved `active` and the file is imported in the same transaction. Fail: the template is saved `rejected` (so the same file is not relearned in a loop) and the import is held `format_check_failed` with the exact row and difference.

### 8.2 An SMS

1. **Which bank** (ARCHITECTURE §5.1 step 3), now with one more door: a sender the person **bound** to one of their accounts (`nett.sms_senders`, `formats.bindSmsSender`). A bank Nett has no plug-in for has no known sender id, so the person's own word is the only safe one. Never a phone number, never a plug-in bank's id. Every other unknown sender is still dropped unstored (D-048), and one-time codes are dropped before anything (unchanged).
2. **Read**: the plug-in first (a bound sender's bank has none: its learned face reads nothing), then the person's learned wordings for that sender, deterministically, inside the request (one indexed read). A match goes on to routing and planning exactly as a plug-in's parse does.
3. **Not read**: stored as today (`ignored`, its shape counted by Capture health).
4. **Learning** (`formats.learnSmsFormat`, off until the disclosure is approved): from one such stored message, outside any transaction around the call. The security filter and the mask come first, so a message about codes, passwords, sign-ins, devices or a blocked card is refused before a request exists. Then the gate, the rate (shared with statements), the reserved spend, the call, settlement, the checks of §3.3, and one transaction that saves the wording and processes the message by it.

**What the phone must do** (iPhone side, owner question 5): the Shortcut forwards only texts that match a plug-in bank's alert patterns, so a bound sender's texts reach Nett today only through the native app's Save to Nett. Forwarding them automatically needs a Shortcut that also matches the person's bound senders, which is a signed-Shortcut release.

## 9. Owner questions

1. **Template sharing.** Per person (built), or shared across people for the same bank layout? Recommendation: per person now; share only templates promoted into code by review.
2. **The disclosure draft.** `AI_DISCLOSURE_FORMATS_DRAFT`: approve, or change it? It differs from Q108's draft where the code sends less (PDF text and SMS amounts masked).
3. **Photos and scanned PDFs.** Every such upload would send the real page, every time. Build it (PR 3) with a one-line "this page goes to OpenAI" confirmation per upload, or not at all? Recommendation: build it with the per-upload confirmation.
4. **The rate.** 10 learning calls per person per day, statements and SMS together.
5. **SMS from banks without a plug-in.** The person names their bank's sender id once (built: the server use-case; no screen yet). Where should it be asked: Settings › the account, or Capture's Bank SMS? And should the Shortcut forward bound senders' texts (a new signed Shortcut), or only the native app's Save to Nett? Recommendation: ask in Capture's Bank SMS beside the account, and ship the Shortcut change with the next signed Shortcut.
6. **A question for a message read unsure.** Add a question kind ("Was this money in or out?"), or keep refusing unsure wordings at learning time and leaving unsure reads to the statement? Recommendation: keep it as built (no new kind) until a real bank's wording needs it; a new kind is an iPhone contract change.
7. **Verified sender ids per bank.** Nett could list each bank's sender ids in the institution catalog, so no one has to type theirs. They must come from the banks, not guesses. Recommendation: collect them as banks are learned, owner-verified, into `INSTITUTIONS`.
