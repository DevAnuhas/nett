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
3. **Which way the balances point is code's, never the model's.** Flipping every amount and every balance together still chains, opens and closes to the cent, so arithmetic alone cannot tell the orientation. The account the person chose anchors it (§3.2), and an answer that disagrees is held.
4. **Nothing reaches the ledger unless validation passes** (§4). A template that fails on the file it was learned from is never saved as active, and the file is held with the exact row and difference (§8.1).
5. **The fast paths stay.** Detection order: the registered plug-ins (ComBank, Sampath, any added later), then the person's saved templates, then learning (only when switched on), then today's honest "Nett can't read this bank's files yet".
6. **A repeat never calls the model.** A file whose header row matches a saved template of the same file type and separator, or an SMS that matches a learned wording, is read by code alone.

## 2. What is sent, minimised

Pinned by type in `packages/server/src/contracts-formats.ts`. A type test fails when a field is added. A new field needs a new disclosure version.

### 2.1 Spreadsheets and CSV (`StatementLayoutRequest`)

- **Up to 19 rows from the top of the file**: at most 10 rows above the table, its header row and its first 8 data rows; or, when no header row is recognisable, the first 19 rows. At most 12 columns, each cell cut to 60 characters.
- **Every number is replaced by `#`, and every letter of a month or weekday name by `@`, shape-preserving** (`maskValues`): `03/12/2026` is `##/##/####`, `03-Nov-2026` is `##-@@@-####`, `-1,250.00` is `-#,###.##`, `8000000001` is `##########`. Every number character counts, in any script (`\p{N}`: superscripts, fractions, circled and Tamil numbers). Signs, separators, currency codes, `DR`/`CR` and other words stay, so the layout is learnable. No amount, balance, date or account number leaves Nett.
- **The owner's name words are removed** (the scrubber's `nameTokens`, as for category descriptors), from every cell.
- What stays: labels (`Opening Balance`, `Debit`), and the descriptions of those rows, which can contain merchants, the names of people paid, and the person's name and address as the bank printed them (except the words of their profile name). The disclosure says so, word for word.
- The container (`csv`, `xlsx`, `pdf_text`). Nothing else: no file name, no account, no bank chosen by the person, no history.

### 2.2 PDF statements with a text layer (a later change)

The same request as §2.1, built from the PDF's text layer (§7), masked exactly as a spreadsheet is, so a text PDF sends no more than a CSV does and the drafted disclosure already covers it. Not built yet: it needs a PDF reader in both runtimes, which comes with photos in a later change.

### 2.3 SMS (`SmsTemplateRequest`, the SMS change)

One message, after one-time codes and security messages are dropped, masked as in §2.1, with its sender's name. Detail in that change.

### 2.4 Photos and scanned PDFs (a later change)

A photo or a scanned PDF has no text to mask. The page image is the only way to read it, and it carries real amounts, balances, the name and address as printed. It is also the only case without a deterministic repeat: without OCR in both runtimes (§7), **every** such upload would need the model to transcribe the page into a table, which code then applies a template to and validates (the running balance catches a misread digit). That is a different promise (real contents, every time), so it waits for its own disclosure version and a per-upload confirmation (owner question 3, §9).

### 2.5 The gate stays shut until the owner approves the words

The approved disclosure (`AI_DISCLOSURE`, version `2026-12-09`) promises Nett never sends "balances, raw bank messages". Masked examples are still bank messages and statement rows, so:

- **The switch** is `FORMAT_LEARNING.enabled` (`packages/server/src/formats/config.ts`), **false**, and frozen.
- **It cannot turn on by itself.** `formatLearningOn()` is true only when the switch is on **and** the current `AI_DISCLOSURE` is approved, is not a draft, says it covers learning (`learnsFormats: true`) and is at least the learned-formats version. A later disclosure that drops the learning words cannot keep learning on. Unit tests hold each condition.
- **The draft** is `AI_DISCLOSURE_FORMATS_DRAFT` in `packages/core/src/ai-disclosure.ts` (`approved: false`). It keeps every approved sentence word for word and adds the learning sentences, `LEARNING_SENT`: the one source the web's learn step renders as it is. It is not exported to the iPhone app and is not shown to anyone until it is approved and becomes `AI_DISCLOSURE`; people then agree again, as for any new version (docs/ai.md §8).
- **Off means today.** An unknown statement is `failed` with `unsupported` and today's words ("This file is not a statement Nett can read yet."); the app API's frozen fixture for an unreadable file is unchanged. No offer reads anything, no model call is made, and no request is built.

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

- **Resolving a proposal**: every column number must name a filled cell of the header row the model points at, and that row must hold labels, not data (no run of four digits). Each column has one meaning. Labels and end markers must be words the sample prints at the start of a **heading or summary cell** (above the table, the header row, or a row that is not a payment: no date or no amount), never a payment's own description; at most 60 characters, with no number, `#` or `@`. Markers (`DR`, `CR`) must be one to eight letters, different for each direction. Unknown keys, a missing field, or a combination that does not make sense refuse the proposal (`invalid_template`), and nothing is saved.
- **The orientation is code's** (`formats/orientation.ts`). A bank account prints what it holds, so its balances are never "what is owed". A card prints what is owed either as positive balances or as signed ones; its own unmarked balances decide (all positive: owed; all negative: signed; mixed or none: held as `orientation`). A `DR` or `CR` printed on a balance decides that balance. A model answer that says otherwise is held (`orientation`). With the orientation fixed, a model that swaps money in and money out fails the running balance.
- **Code infers the rest from the real file**: the date format (the one supported format that reads every date cell in the rows' order; two that both fit, as with `03/04` either way, is `ambiguous_dates`, and the person is asked day first or month first, §8.1), and the amounts (`parseAmount`, numeric cells as Sampath reads them).
- **Finding it again**: a file matches a template when it is the same file type with the same separator, and one of its first 60 visible-sheet rows equals the template's `header` exactly. The first saved template that matches is applied. A matching template whose file then fails validation holds the import (§4); it never falls through to another reading. A hidden XLSX sheet is never sampled or matched.

### 3.3 The SMS template (the SMS change)

Per sender: the example's literal wording with typed slots, compiled by code into one anchored regular expression. Detail in that change.

### 3.4 Storage (`nett.learned_formats`, migration `20261210100000_learned_formats.sql`)

| Column                     | Meaning                                                                      |
| -------------------------- | ---------------------------------------------------------------------------- |
| `kind`                     | `statement` (the SMS change adds `sms`)                                      |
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
- **No raw content**: no cell values, no file, no SMS text. The original file stays where it is today (`originals`, Storage). **A refusal keeps no heading, label or column** (only its schema and file type), except a refusal for dates that read two ways, which keeps its layout so the person's day-first or month-first answer needs no second call.
- **The bank follows the account**: a later file read by a template is filed under its account's institution now, so changing an account's bank moves the template's files with it.
- **Start over** wipes it (an owner table, listed in the reset), **account deletion** cascades it.
- **Versioning and invalidation**: a bank that changes its labels produces a header no template matches, so the file is unknown again and is offered for learning (when on). A bank that keeps its labels but changes what a column means fails validation: the import is held, the person sees the row, and the upload offers to learn the layout again, which retires the old template. A change to the template's shape bumps `template_schema`; code reads only schemas it knows, so an old row is unknown, never misread.

## 4. Validation (`packages/core/src/formats/validate.ts`)

Run on what Apply produced, for every learned file, before `importStatement` sees it. Then `importStatement` runs its own self-check and reconciliation as for any plug-in. Each rule has a code; the first failure wins, with the exact row where there is one.

| Code              | Rule                                                                                                                                                                                                                                                                             |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `orientation`     | Decided before the rest (§3.2): the balances point the way the account says; an answer that disagrees, or a card whose balances can't say, is held.                                                                                                                              |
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

**Show the mismatch and ask** reuses the held-import flow ("held with the exact row and difference"): `status: 'held'`, `heldReason: { kind: 'format_check_failed', check, message, line }` and, for `balance_chain` and `closing`, the existing `selfCheck` failure with the row, expected, printed and difference. The web shows it like every held import and, while learning is on, offers "Learn this layout again" beside "Import another file" (§8.1). Installed iPhone builds decode an unknown held kind and show its `message`.

## 5. Confidence for SMS (the SMS change)

A low-confidence reading becomes a question or a hold, never a guess. Detail in that change.

## 6. Limits

No new path around any of them. Learning a statement layout is `ai_calls.kind = 'statement_format'`, so its spend is attributable in the project-wide reservations.

1. **The switch** (§2.5): off means nothing is read, offered, built or sent.
2. **Consent and the gate**: `requireAiGate` (the person's AI switch, `consentCounts` against the current disclosure, not the demo, a model configured, Nett's global switch, the cap).
3. **The rate**: at most `FORMAT_LEARNING.learnsPerDay` (10, proposed) learning calls per person in any 24 hours, counted from `ai_calls` and the project-wide reservations under the per-owner rate lock, calls in flight included (as Explain, D-122).
4. **Reserve before the call**: the call's `ai_calls` row is inserted in flight, then `nett.ai_reserve_budget` reserves the ceiling against the USD 5 daily cap and re-checks consent, before any byte is sent.
5. **The cap and the latch**: settlement through `nett.ai_settle_call` books the spend and latches the global switch at the cap, as for every call.
6. **Lost calls**: a timeout or a network failure that may have reached OpenAI settles with an estimated cost (the reserved ceiling), exactly as Explain does.
7. **No transaction around the call**: one short transaction to check and reserve, the call with no connection held, one to settle, one to save and import.

## 7. Files in both runtimes

| Format                | How it is read                                                                                                                        | Node (web) | Deno (functions)                   |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ---------- | ---------------------------------- |
| CSV (`,` `;` tab)     | Nett's RFC 4180 reader (`parseCsv`), the delimiter detected from the first lines                                                      | yes        | yes                                |
| XLSX / ODS            | SheetJS from bytes, after `checkZip` (as Sampath); hidden sheets left out; parsed once per upload                                     | yes        | yes                                |
| PDF with a text layer | a later change, proposed: `unpdf` (PDF.js built for serverless runtimes, no `node:*`, no worker), a new dependency for its own review | yes        | yes (npm specifier, as `postgres`) |
| Scanned PDF, photo    | not readable without OCR; no OCR runs in both runtimes within the function limits (§2.4)                                              | —          | —                                  |
| Legacy `.xls`         | refused, as today                                                                                                                     | —          | —                                  |

`core/formats/read.ts` is where the PDF reader joins; today a PDF is refused there, so a PDF of an unknown bank fails exactly as before.

Learning runs where the web runs (Node): it needs the model and the person's answers in one place. The MCP and app API import paths read saved templates (deterministic) in both runtimes, and the app API already takes the account a file is for; learning from the app is a later, additive route.

## 8. The flows

### 8.1 A statement

1. `importStatement` (one transaction, as today): plug-ins, then saved templates. A template that matches and validates is imported like a plug-in's file (`bank_code` from the template's account, `format` `learned-<container>-v1`, rows classified by the generic classifier). A template that matches but fails validation holds `format_check_failed`. None matches: `failed`, `unsupported`, today's words.
2. **A file that names no account** (a learned layout without an account number) is never routed to the account its layout was learned for: two accounts at one bank share a layout. It is held `account_not_named` (installed apps show its words), and the web asks which account it is for and imports the same file into the chosen one. The app API already accepts the chosen `accountId`.
3. **While learning is on for this person**, an upload that nothing reads cleanly comes back as an offer instead of a failed or held import: learn this layout (nothing reads it), or learn it again (a saved layout reads it but fails a check). The offer says what goes to OpenAI in the disclosure's own words and asks which account the file is for. **Learning this format…** runs `formats.learnStatementFormat` (§6.7).
4. Learn → resolve → decide the orientation → apply to the whole real file → validate. Pass: the template is saved `active` and the file is imported in the same transaction. Fail: the refusal is kept (no layout), and the import is held `format_check_failed` with the exact row and difference. **Dates that read two ways** come back to the person as "day first or month first?"; the answer applies the layout kept for that, with no second call, and code still checks every row.

### 8.2 An SMS (the SMS change)

Detail in that change.

## 9. Owner questions

1. **Template sharing.** Per person (built), or shared across people for the same bank layout? Recommendation: per person now; share only templates promoted into code by review.
2. **The disclosure draft.** `AI_DISCLOSURE_FORMATS_DRAFT` (its learning sentences are `LEARNING_SENT`): approve, or change it? It sends less than the earlier draft proposed: PDF text and SMS amounts are masked too, and month and day names with them.
3. **Photos and scanned PDFs.** Every such upload would send the real page, every time. Build it with a one-line "this page goes to OpenAI" confirmation per upload and its own disclosure version, or not at all? Recommendation: build it with the per-upload confirmation.
4. **The rate.** 10 learning calls per person per day.
