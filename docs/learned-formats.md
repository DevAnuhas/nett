# Learned formats: statements and SMS from any bank (design)

Nett reads ComBank and Sampath with hand-written plug-ins (ARCHITECTURE §4). Every other bank is manual today. This design lets AI learn a bank's statement layout or SMS wording **once**, as a template, and lets code read every later file or message in that format deterministically, without AI. The decision is [D-131](DECISIONS.md#d-131-learned-formats-ai-proposes-a-template-code-reads-and-checks-every-file).

Nothing is sent until the owner approves a new disclosure (§2.5). Until then the code is complete, tested with recorded synthetic model answers, and switched off.

PDF statements with a text layer (§2.2, §7) are designed here and not built yet; how they are read is [D-135](DECISIONS.md#d-135-pdf-statements-the-text-layer-read-like-a-spreadsheet). Photos and scanned PDFs are a separate design that waits for the owner (§2.4).

Contents: §1 the engine · §2 what is sent · §3 templates and storage · §4 validation · §5 SMS confidence · §6 limits · §7 files and runtimes · §8 the flows · §9 owner questions · §10 tests for PDFs.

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

### 2.2 PDF statements with a text layer (designed, not built)

The same request as §2.1. Code turns the PDF's text layer into one sheet of rows and cells (§7.1); `statementSample`, `maskValues` and the name scrub run on it unchanged, and the request's container is `pdf_text`. A later PDF in a learned layout is read by code alone, as a spreadsheet is (§7.1).

- **What is read**: the text PDF.js gives for each page, horizontal, inside the page and at least 2 points tall. Rotated text (a diagonal "COPY" watermark) and text outside the page are left out. Text the file draws where a reader can't see it is still read: text in white, text clipped away, text under a picture. It is text the bank put in the file, and it is sampled, masked and scrubbed like the rest.
- **Hidden text** (drawn invisibly, as a scanner's OCR layer is) is never read as a text PDF: a page with hidden text over a picture is a scan, and hidden text on any other page refuses the file (§7.2).
- **Never read, never sent**: the file's metadata (title, author, producer), annotations, form fields, links, bookmarks and attached files.
- **Letter-spaced words.** A PDF often prints a heading or a name one letter at a time ("P E R E R A", "N O V"), which reads as one-letter words, and those slip past the name scrub and the month mask. For every container, a run of three or more single letters separated by single spaces is joined, and every name word and every month or day name found anywhere inside the joined letters ("M R P E R E R A" holds "PERERA") is removed or masked letter by letter, its spaces kept (`maskValues`, `withoutName`).
- **A locked PDF** opens with a password typed for that upload (§7.3, owner question 5), used once in memory and kept nowhere: not sent to OpenAI, not in the database, the audit, a log, an error message or the stored file.

**Does the drafted disclosure cover it, word for word?** `LEARNING_SENT.statements`, sentence by sentence, against what the PDF request would send:

| The draft says                                                                                       | For a text PDF                                                                                                                                                                                                                |
| ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "the kind of file it is"                                                                             | holds: `pdf_text`                                                                                                                                                                                                             |
| "and part of one sheet of it"                                                                        | **does not hold literally**: a PDF has pages, not sheets. Nett reads its pages as one sheet, but a reader can't know that.                                                                                                    |
| the heading row, up to 10 rows above and 8 after; else the first 19 rows                             | holds: the same `statementSample` on the rows code built                                                                                                                                                                      |
| at most 12 columns and 60 characters a cell                                                          | holds: the cells are code's, cut the same way                                                                                                                                                                                 |
| every email address, number and month or day name replaced                                           | holds: the same `maskValues`, letter-spaced month names included (above)                                                                                                                                                      |
| "The other words are sent as the bank printed them", merchants, people's names, the person's address | holds: every word read is one the bank's file draws; the proposed phrase below says that text in the file that isn't visible (white, clipped, under a picture) is read too; a scanner's hidden OCR layer is never read (§7.2) |
| the owner's name words of three letters or more removed                                              | holds: the same scrub, letter-spaced names included (above)                                                                                                                                                                   |

So one phrase needs a change: "…and part of one sheet of it (Nett reads a PDF's pages, including any text in the file that isn't visible, as one sheet)." This design only proposes it. The build of this change puts it into `LEARNING_SENT.statements` in the draft, which is not approved, shown or consented to yet, so no new disclosure version is needed; the owner approves one final text (owner question 2).

### 2.3 SMS (`SmsTemplateRequest`, the SMS change)

One message, after one-time codes and security messages are dropped, masked as in §2.1, with its sender's name. Detail in that change.

### 2.4 Photos and scanned PDFs (a later change)

A photo or a scanned PDF has no text to mask. The page image is the only way to read it, and it carries real amounts, balances, the name and address as printed. It is also the only case without a deterministic repeat: without OCR in both runtimes (§7), **every** such upload would need the model to transcribe the page into a table, which code then applies a template to and validates (the running balance catches a misread digit). That is a different promise (real contents, every time), so it waits for its own disclosure version and a per-upload confirmation (owner question 3, §9).

### 2.5 The gate stays shut until the owner approves the words

The approved disclosure (`AI_DISCLOSURE`, version `2026-12-09`) promises Nett never sends "balances, raw bank messages". Masked examples are still bank messages and statement rows, so:

- **The switch** is `FORMAT_LEARNING.enabled` (`packages/server/src/formats/config.ts`), **false**, and frozen.
- **It cannot turn on by itself.** `formatLearningOn()` is true only when the switch is on **and** the current `AI_DISCLOSURE` is approved, is not a draft, says it covers learning (`learnsFormats: true`) and is at least the learned-formats version. A later disclosure that drops the learning words cannot keep learning on. Unit tests hold each condition.
- **The draft** is `AI_DISCLOSURE_FORMATS_DRAFT` in `packages/core/src/ai-disclosure.ts` (`approved: false`). It adds the learning sentences, `LEARNING_SENT` (the one source the web's learn step renders as it is), and keeps every approved sentence word for word except two that learning would make untrue: what is never sent no longer lists raw bank messages, and no longer says the profile name is never sent (a statement or message carries it as the bank printed it). It is not exported to the iPhone app and is not shown to anyone until it is approved and becomes `AI_DISCLOSURE`; people then agree again, as for any new version (docs/ai.md §8).
- **Off means today.** An unknown statement is `failed` with `unsupported` and today's words ("This file is not a statement Nett can read yet."); the app API's frozen fixture for an unreadable file is unchanged. No offer reads anything, no model call is made, and no request is built. One change reaches every import, switch on or off: an answered hold is hidden (§8.1, step 5).
- **Off, for PDFs**, path by path:
  - **A text PDF** is opened only when the person has a saved PDF layout (learned while learning was on), and is then read by code alone, as a saved CSV layout is read today with the switch off. Otherwise it is not opened at all and fails exactly as a PDF fails today, so for everyone who never learned a PDF layout nothing changes. The web's picker takes PDFs only while learning is on or a saved PDF layout exists.
  - **A locked PDF** is not opened, and no password is asked for, unless it would be read (above).
  - **A scan** sends nothing, ever, in this change: with learning off it fails as a PDF fails today; with learning on it fails with its own words (§7.2).
  - **The use-cases.** `submitStatement`, the one entry the web and the app call (§8.4), is today's `importStatement` while the switch is off: a test holds its result equal to `importStatement`'s for every kind of file. `learnStatementFormat` refuses `ai_unavailable` off as its first step, before it reads the file, touches the database (its one audit row aside), reserves anything or builds a request; the request builder is only reachable after that step.
  - **Both runtimes.** This change makes learning reachable from the app API, which runs in Deno, and with it learning CSV and XLSX layouts on the iPhone, not only PDFs (§8.4). The proof that off sends nothing runs in both: the same tests under vitest (Node) and `deno test` (the app API's runtime). §10 lists them.

## 3. Templates

### 3.1 Scope: per person now, shared later (owner question 1)

- **Built: per person.** `nett.learned_formats` is an owner table under RLS, like every other. A template learned from one person's file reads only that person's files.
- **Proposed for later: shared layouts.** A template holds layout only (header labels, column positions, the date format, label words, SMS literal wording), never a value. Sharing it across people for the same bank would mean the second person's first file needs no model call. The risk: anyone can upload a crafted file, so a shared template must not be trusted because one person's file validated. Recommendation: share only templates promoted by review into code (a "learned" plug-in in `packages/core/src/parsers/learned/`, data plus fixtures), the way a bank is added today.

### 3.2 The statement template (`StatementTemplate`, `packages/core/src/formats/statement-template.ts`)

```
schema 1
container        csv | xlsx | pdf_text, and the CSV delimiter
reader           pdf_text only: the PDF reader's version (§7.1)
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
- **A PDF layout carries its reader** (`reader: 'pdf-1'`, in the layout key too). A template's column numbers count the cells code made, so they mean something only for the code that made them. A change to the PDF reader that moves any cell of any fixture bumps its version, and a template of an older reader is never read: the file is unknown again and is offered for learning, never misread. No PDF template exists yet, so this adds a field without a schema change.
- **One heading, at one position, for learning and reading, every container.** Apply finds a template's heading at its first match within the first `HEADER_SEARCH_ROWS` (60) rows (`locateHeader`, `apply.ts`), but the sample's `guessHeader` (`sample.ts`) keeps the heading with the strictly longest run of rows under it, anywhere in the sheet. On a PDF whose first page holds fewer rows, it can choose page 2's repeat of the heading, and learning would then read from page 2 and lose page 1's payments. So one function gives the window for every reader: the first 60 rows of each sheet for a spreadsheet, and for a PDF the first 60 rows of **each page** (the table knows where its pages start), so a full cover page and page 2's own top block can't push the heading out of reach. The sample anchors on the first row within the window whose labels equal its heading (for a PDF, the table heading the reader chose, §7.1); the learn path reads from `locateHeader`'s position for those labels, never the model's, and refuses the layout when the model's heading is at a different `{ sheet, row }`. `locateHeader` returns the first sheet with a match and the resolver takes the sheet from the sample (`statement-template.ts`), so the two are compared as `{ sheet, row }`. An invariant test compares those positions, not only labels: for any table, the `{ sheet, row }` the sample anchors on is the one `locateHeader` finds.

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

**Page breaks, for every container (designed with PDFs).** A multi-page statement prints lines at its page breaks that are not payments: a balance brought or carried forward, a total for the page. Today each holds the import (`unread_row`). Two rules let some of them through, and only when they check:

- **A balance line**: a line with a balance and no amount is skipped when its balance equals the running balance at that point (the opening plus every row before it, in the statement's order), and held as today when it doesn't. So "Balance B/F 12,000.00" is skipped only if 12,000.00 is what the rows above add up to.
- **A page total** is skipped only when all of these hold: it starts with a label the template learned for a total (`labels.totalOut`, `labels.totalIn`) or an end marker, or the PDF reader marked it as a repeated page total (the same line, numbers masked, at the bottom of two or more pages, with amounts and no date, §7.1: the sample rarely reaches a page's bottom, so code learns this one from the file); it has no date; it prints no balance, or one equal to the running balance there; its money out and money in (with one amount column, its amount) equal the sums of the rows since the table started or since the last page total; and those are two or more rows, or one row when the line prints the running balance. An end marker on such a line ends the table only when no dated payment follows it. Any other line holds as today.
- **No derived closing after a skip.** A skipped line at the very end of the table has no later balance to check it. So when anything after the last row read as a payment was skipped or dropped (a balance line, a page total, an opening or closing line, a line the PDF reader dropped as furniture, which it reports, or a blank page), the closing must be printed (a closing label or line); a closing derived from the last row's balance (`derivedClosing`, `parsers/shared/statement.ts`) is refused (`unverifiable`).
- **Summary lines inside the table are checked too.** An opening line after the first payment, and a closing line before the last one, are balance lines: skipped only when they equal the running balance there, else held, and after the last payment they refuse a derived closing like any skip. Today `apply.ts` takes the first line starting with the opening label wherever it is (`openingRow ??=`) and the last closing line (`closingRow =`) without checking either; existing code, fixed in this change's build.

These rules only turn holds into checked skips. A payment can't pass as one: it has an amount (so it is no balance line), or it has no date, a total's label or a repeated page-bottom place, and exactly the sums of the rows above it (one row only with the running balance printed, which a payment's own balance would not equal).

**Show the mismatch and ask** reuses the held-import flow ("held with the exact row and difference"): `status: 'held'`, `heldReason: { kind: 'format_check_failed', check, message, line }` and, for `balance_chain` and `closing`, the existing `selfCheck` failure with the row, expected, printed and difference. The web shows it like every held import and, while learning is on, offers "Choose the file again to learn its layout" beside "Import another file" (§8.1). Installed iPhone builds decode an unknown held kind and show its `message`.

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

**PDFs.** Learning a PDF's layout is a statement layout call like any other: the same switch, gate, rate (`learnsPerDay`, shared with spreadsheets), reservation and cap. Reading a PDF adds limits of its own, each checked before any page is read:

| Limit                 | Value (proposed)                                                                                                                                                                                                                                                                                                                                                                                                                                               | Over it                                                                                                    |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| File size             | as today: 5 MiB on the web, 5.25 MB decoded through the app API and MCP (`APP_LIMITS`). On the web the action's `5mb` (`next.config.ts`) limits the whole form, not the file, so a file just under the picker's 5 MiB (`statement-file.ts`) fails with an unclear error: the picker's limit leaves room for the form's other fields, and a body over the action's limit gets the same words as an oversized file (existing code, fixed in this change's build) | refused before reading, today's words                                                                      |
| Pages                 | one limit for the web, the app API and MCP, set from the Deno measurement (§7.1); proposed 25                                                                                                                                                                                                                                                                                                                                                                  | "This PDF has more than 25 pages. Download one month at a time."                                           |
| A picture in the file | at most 16 megapixels, read from its declared size before PDF.js decodes anything (§7.1)                                                                                                                                                                                                                                                                                                                                                                       | "Nett couldn't open this PDF." (a declared picture can't allocate gigabytes, and none is silently removed) |

## 7. Files in both runtimes

| Format                | How it is read                                                                                                                                                  | Node (web) | Deno (functions)                                                   |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | ------------------------------------------------------------------ |
| CSV (`,` `;` tab)     | Nett's RFC 4180 reader (`parseCsv`), the delimiter detected from the first lines                                                                                | yes        | yes                                                                |
| XLSX / ODS            | SheetJS from bytes, after `checkZip` (as Sampath); hidden sheets left out; parsed once per import (while learning is on, the upload's offer reads it once more) | yes        | yes                                                                |
| PDF with a text layer | designed: `unpdf` (PDF.js built for serverless runtimes), its positioned text made into one sheet (§7.1)                                                        | yes        | yes (npm specifier, as `postgres`; in a function of its own, §7.1) |
| Scanned PDF, photo    | not read: a scanned PDF is refused with words (§7.2); photos and scans are a separate design for the owner (§2.4)                                               | —          | —                                                                  |
| Legacy `.xls`         | refused, as today                                                                                                                                               | —          | —                                                                  |

`core/formats/read.ts` is where the PDF reader joins; today a PDF is refused there, so a PDF of an unknown bank fails exactly as before.

Learning runs where the web runs (Node) today: it needs the model and the person's answers in one place. The MCP and app API import paths read saved templates (deterministic) in both runtimes, and the app API already takes the account a file is for. With PDFs the app API gains learning too, in Deno (§8.4): a model call waits rather than computes, and both adapters call the same use-case.

### 7.1 Reading a text PDF as a table (`core/formats/pdf.ts`, `pdf-table.ts`)

**The library: `unpdf`, pinned exactly at 2.2.3.** MIT, no dependencies, 3.1 MB unpacked (its `dist` about 2.6 MB). It ships a build of Mozilla's PDF.js (Apache-2.0) made for serverless runtimes: no `node:*`, no worker, no canvas. It runs in Node 24+ (the repo's floor) and in Deno through an `npm:` specifier, as `postgres` does. 3.0.0 came out on 7 December 2026 and waits until it has been out a fortnight and passed its own review. Rejected: `pdfjs-dist` itself (37 MB, its legacy build and worker set up per runtime; `unpdf` is that work done), `pdf-parse` (old PDF.js, Node only), `pdf-lib` (writes PDFs, can't extract text), and sending the PDF to OpenAI (the whole file, unmasked).

- **Our own page loop, not `unpdf`'s helpers.** Given bytes, `extractTextItems` and `inspectPages` open the file with `unpdf`'s defaults (system fonts, a WebAssembly choice that depends on the runtime, `pdfjs-dist` assets in Node), and `inspectPages` given an open document skips `page.cleanup()`. So `pdf.ts` opens the file once with explicit options (`getDocumentProxy`), and for each page reads its text (`getTextContent`) and its operator list (hidden text, and where pictures are drawn), calls `page.cleanup()`, and moves on; `destroy()` runs at the end, whatever happened.
- **Globals.** `unpdf` installs a few globals and prototype methods PDF.js relies on (polyfills) on first use (`loadPDFJS` → `polyfillDOMMatrix`), not on import. Only `pdf.ts` uses it, only when a PDF arrives (below). A test lists the globals after the first call, so an upgrade that adds more shows up in review.
- **The same reading in Node and Deno.** Every `getDocument` option is passed explicitly, the same in both runtimes: no system fonts, no font faces, no eval, no fetching, an explicit WebAssembly setting, `verbosity` 0, `maxImageSize`, and `stopAtErrors: true`, so a part of the file PDF.js can't parse fails the read instead of being skipped with a silenced warning. `pdfjs-dist` is never installed: with it present, `unpdf` in Node switches to that package's fonts and decoders, so a CI check fails if it appears in the lockfile. A golden test reads the same synthetic fixtures under vitest and under `deno test` and compares the sheets cell for cell.
- **Pictures that can't be read never vanish unseen.** In the pinned PDF.js (checked in `unpdf` 2.2.3), a picture over `maxImageSize` is removed with only a warning unless `stopAtErrors` is set; with it set, the read fails, inline pictures included. A picture whose width or height is missing or not a number is removed with only a warning **whatever the options**, and doesn't appear in the operator list, so it can't be refused from there. So: before the file is opened, a byte scan reads every top-level picture's declared width and height (an image stream is always a top-level object, never inside an object stream, so its dictionary is in the raw bytes even in a locked file) and refuses the file when one is over 16 megapixels or doesn't state its size as two numbers. Inline pictures (`BI … ID … EI` inside a page's content) are invisible to that scan; one with no usable size is the one picture PDF.js can still drop unseen. A page that loses its only picture that way reads as blank, and a blank page is allowed only after the last text page, where it refuses a derived closing (§7.2, §4), so such a page can never hide payments.
- **Untrusted files, in a function of their own.** Every PDF is the person's upload and is treated as hostile: the size limit, the page count and the picture scan before any page is read, nothing asked for but text and the operator lists. PDF.js runs no scripts, and a parse can't be stopped midway. An Edge Function has 2 s of CPU per **worker** and 256 MB of memory, and a worker serves several requests, so a pathological PDF could use up a worker's budget and fail other people's requests on it. So reading PDFs runs from the start in a function of its own (`supabase/functions/statement-files`): the app API and MCP hand it a PDF and nothing else, so a hostile file can only exhaust a worker that serves PDFs. Pages are inspected one at a time, and reading stops at the first scan page (§7.2). The worst cases are measured in Deno before this ships (a 25-page text PDF with a logo on every page, and a scanned PDF with a text layer, whose operator lists decode every picture), and the page limit, one for the web, the app API and MCP, is set from that measurement.
- **The bundle.** Functions are deployed through the hosted bundler, whose limit is 5 MB. `unpdf`'s `dist` is about 2.6 MB and only the PDF function carries it, so the app and MCP bundles (1.56 MB and 1.49 MB in CI today) don't grow; the PDF function's bundle is measured before anything builds on it.

**Text runs into rows and cells**, pure and deterministic (`pdf-table.ts`, tested on positioned items without any PDF):

1. **Items**: each page's text items with their position and size. Left out: empty items, text outside the page, rotated text (a watermark), text under 2 points. The same text drawn twice within half a point (fake bold) is one item. A page turned by `/Rotate` has its items turned back first, so a landscape statement reads left to right.
2. **Lines**: items whose baselines are within half the page's typical font size form one line, top to bottom, each line's items left to right.
3. **Cells by gaps**: within a line, items closer than about two spaces join into one cell (with a space when they are a word apart).
4. **The table heading, chosen across all pages.** A _label line_ is a line of three or more cells with no number. A heading is a label line with a line that has a number directly beneath it; a line with no number directly above or under it is part of its _heading block_ (a heading on two lines, "Value" over "Date"; a group heading, "Amount (LKR)" over "Debit | Credit"). The table heading is the heading whose block has the longest run of lines with amounts under it, at its first appearance in the file, so a cover or summary page 1 doesn't decide it. The sample anchors on it (§3.2).
5. **Page furniture, before any other heading is chosen.** A line is furniture only when its text is **identical, unmasked**, on two or more pages at about the same height, ignoring a token equal to that page's number or the page count: the bank's address block, the account block, "Page 2 of 3", a "Generated on 01/12/2026 10:32" footer (the same stamp on every page), a footer of three cells such as "Prepared by | Checked by | Approved". It is dropped on every page. A payment can't be furniture: it differs by its date, its amount or its balance. Never furniture either:
   - every line of the table's heading block and its repeats (apply skips the repeated heading, `regionOf`);
   - the lines of the first page above the table heading's first appearance (they carry the statement's labels, read once; their repeats on later pages are dropped);
   - a line holding a number with a decimal part or thousands separators, even when identical on two pages;
   - a line at the bottom of two or more pages, the same only once numbers are masked, with amounts and no date: it is marked a _repeated page total_ for the check of §4, not dropped.

   On a one-page PDF nothing repeats, so a line that is only a page number ("Page 1 of 1", "1/1", "- 1 -") is dropped by its shape. **The reader reports every line it drops** with the line it followed, so apply knows when anything was dropped after the last row read (§4).

6. **Columns from the headings that remain.** Each heading block sets the columns for the lines under it until the next heading: each heading cell owns the band from halfway to its left neighbour to halfway to its right one; where an upper cell spans several lower ones, its words go before each of theirs ("amount (lkr) debit", "amount (lkr) credit"). Every line under the heading is cut into its bands: an item that reads as a number goes to the band its right edge falls in (amounts are right-aligned), any other item to the band its middle falls in, so a blank money-out cell stays blank and the money-in amount keeps its column. **A straddle marks its line unclear**: a number whose right edge lies within 2 points of a band's edge, so it can't be told which column it ends in (a wide right-aligned amount under a narrow "Dr" spills left across the edge and is fine, since only its right edge counts), or another item with more than a quarter of its width across a band's edge. Apply holds an unclear line inside the table (`unread_row`: "Row 14 of the file has text across two columns"), never guesses. Lines above the first heading on a page keep their gap cells, in order: they hold the statement's labels ("Account Number: …"), read by `valueForLabel` as in a spreadsheet. A page with no heading of its own carries over the table heading's columns.
7. **Pages into one sheet**, in page order.
8. **Totals**: a closing "Total" line after the last payment is an end marker with `labels.totalOut`/`totalIn`, checked by `totals` (§4); page totals and balances carried between pages are the page-break rules of §4.

The reader is a judgement about layout, never about values: a wrong cut puts an amount in the wrong column, which the running balance, the opening and closing or the totals then refuse, or leaves a line unclear, which holds. What it can still get wrong is text: a footer under the last payment of a one-page PDF with no end marker between them, landing in the description column, is joined to that payment's description, as a carried-over description is in a spreadsheet. The reader's version (`pdf-1`) is saved with every PDF layout (§3.2).

**A later PDF of the same layout** is read the same way, by the same code: `readStatementTable` makes the sheet, no plug-in reads it, `activeStatementTemplates` gives the saved layouts, `applyStatementTemplate` matches the same container, reader and heading row and reads every row, and `validateLearnedStatement` runs every check of §4 before `importStatement` runs its own. No model, no request.

### 7.2 Telling a scan from a text PDF

The page loop measures every page from its text and its operator list: how much text it shows, how much text it hides (drawn invisibly), and how much of it is pictures. "Most of a page" is more than half of it.

- **A scan page**: pictures cover most of it and it hides text (a scanner's OCR layer: someone's OCR, not what the bank printed, so never read), or pictures cover most of it and it shows fewer than 40 characters.
- **A blank page**: no text at all, shown or hidden, and no pictures. Allowed only after the last text page; left out there, and it counts as dropped after the last row read (§4).
- **A text page**: a page that shows text and hides none.
- **Refused**: hidden text on any page that isn't a scan page: "This PDF has hidden text, so Nett can't read it."

The file is a **text PDF** when it has at least one text page and every other page is a text page, except that blank pages may follow the last text page, and the last non-blank page may look like a scan page if it shows some text and hides none (a short last page printed over a full-page background picture). A blank page anywhere else refuses the file, so a page whose only picture PDF.js dropped can't hide rows in the middle. It is a **scan** when every page is a scan page; in this change a scan is refused: "Nett can't read scanned PDFs yet. Import the PDF your bank sent, or a CSV or XLSX export." (photos and scans are a separate design, §2.4). Any other mix is refused: "Some pages of this PDF are pictures and some are text, so Nett can't read it." Reading stops at the first page that settles the answer as a scan or a refusal. The thresholds are constants with tests on each side of them.

### 7.3 Locked PDFs (owner question 5)

Sri Lankan banks often lock e-statements with a password such as the national ID number or a date of birth. Three ways:

|                                                                                                    | For                                            | Against                                                                                                               |
| -------------------------------------------------------------------------------------------------- | ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| **Ask for the password on each upload, use it once, keep it nowhere** (recommended)                | the statement imports as it came from the bank | the person types it every time; Nett briefly holds a secret that is often their ID number                             |
| Refuse with words: "This PDF is locked with a password. Save a copy without it, then import that." | Nett never sees the password                   | on an iPhone there is no easy way to save an unlocked copy; most bank PDFs would be refused                           |
| Keep the password per account so later files open by themselves                                    | no typing after the first time                 | Nett would store a secret that is often the person's ID number, for every account; a breach leaks it. Not recommended |

**Recommended, in detail.** An upload of a locked PDF comes back "needs a password" (nothing read, nothing stored). The person types it; the same file goes again with `password`. The server opens the file with it in memory, reads it as any PDF, and drops it. It never reaches OpenAI, the database, the audit, a log or an error message, and the stored original is the file exactly as uploaded, still locked. A wrong password comes back "That password didn't open this PDF.", and the per-minute write limit bounds retries. A password is never asked for while learning is off and no saved PDF layout exists (§2.5).

- **No password saving.** The field must not offer to save the password in a browser or iCloud Keychain: on the web it has `autocomplete="off"` and the password managers' ignore attributes and is sent by the Server Action without a form submission a browser would treat as a sign-in; on the iPhone it is a secure field whose content type is not a password, so the Keychain doesn't offer to keep it (to check on a device). Chrome also offers to save when a password field disappears after a successful request, so an end-to-end run in Chromium with password saving on checks, after the field goes, that the profile kept no password.
- **MCP refuses locked PDFs** and never takes a password: "This PDF is locked with a password. Import it in Nett on the web or the iPhone." An agent should never hold the person's ID number.
- Remembering the password in the iPhone's Keychain on the device, so Nett's servers still never keep it, is a later option for the owner.

Draft words: "This PDF is locked with a password. Enter it to import the statement. Nett uses it once to open this file and doesn't keep it." Field: "PDF password". Button: "Open".

### 7.4 What is stored

- **A text PDF** is stored as uploaded, like any statement file (`originals/<owner>/statements/<yyyy>/<uuid>.pdf`), and kept as every statement file is: until Start over or account deletion (§3.4, ARCHITECTURE §8.6). **A locked PDF** is stored as uploaded, still locked. **A refused scan** is stored as a failed import, as an unreadable file is today.
- **Never stored**: the password, and the layout request (as today).

## 8. The flows

### 8.1 A statement

1. `importStatement` (one transaction, as today): plug-ins, then saved templates. A template that matches and validates is imported like a plug-in's file (`bank_code` from the template's account, `format` `learned-<container>-v1`, rows classified by the generic classifier). A template that matches but fails validation holds `format_check_failed`. None matches: `failed`, `unsupported`, today's words.
2. **A file that names no account** (a learned layout without an account number) is never routed to the account its layout was learned for: two accounts at one bank share a layout. It is held `account_not_named` (installed apps show its words), and the web asks which account it is for and imports the same file into the chosen one. The app API already accepts the chosen `accountId`.
3. **While learning is on for this person**, an upload that nothing reads cleanly comes back as an offer instead of a failed or held import: learn this layout (nothing reads it), or learn it again (a saved layout reads it but fails a check). The offer says what goes to OpenAI in the disclosure's own words and asks which account the file is for. **Learning this format…** runs `formats.learnStatementFormat` (§6.7).
4. Learn → resolve → decide the orientation → apply to the whole real file → validate. Pass: the template is saved `active` and the file is imported in the same transaction. Fail: the refusal is kept (no layout), and the import is held `format_check_failed` with the exact row and difference. **Dates that read two ways** come back to the person as "day first or month first?", and **a card whose balances can't say** as "Is Rs 2,750.00 what you owe on this card?"; each answer applies the layout kept for it, with no second call, and code still checks every row.
5. **An answered hold disappears.** Asking which account, which date order, or whether a card's balance is owed holds the first attempt; the answer reconciles the same file. Every read for people (the web's lists, `getImportStatus`, the app API) hides a held import that a later reconcile of the same file took over, and reading it by id answers with that reconciled import. This holds for every import, plug-in banks' holds included and with learning off, and Start over counts such a file once.

### 8.2 An SMS (the SMS change)

Detail in that change.

### 8.3 A PDF statement (designed)

1. **The picker** takes `.pdf` while learning is on, or when the person has a saved PDF layout; otherwise today's words refuse it before upload ("A .pdf file is not a statement export…"). The page learns which from the server when it loads.
2. **One read of the file** (`readStatementTable`): locked → comes back "needs a password" (§7.3), and every later step of this upload sends the file with it again; the web keeps it in the form's memory for this upload only, never in storage or a URL. A scan, or pages of both kinds → refused (§7.2). A text PDF → one sheet (§7.1).
3. **Then exactly §8.1**: plug-ins (none reads a PDF today), the saved layouts of the same container and reader, the offer while learning is on (the same `LEARNING_SENT` words and the account choice), learning, the answers to dates and card direction, and the account a file names or the person picks.

### 8.4 The app API: the same features on the iPhone

The owner's rule is that the web and the iPhone app have the same features, so the app API gets PDFs, learning and locked PDFs together with the web, and the iPhone owner builds the app's side against this contract (`apps/ios` and `docs/ios` are theirs). Both adapters call **one** use-case (`formats.submitStatement`), so the web and the app can't drift: it reads the file once and answers what happens next. Learning arrives in the app with it, so the iPhone also learns CSV and XLSX layouts, not only PDFs. A PDF is read in its own function (§7.1): the app API and MCP hand it the file and take back the table.

`POST /v1/imports?capability=statement-files-v1` (the existing route, opted in the way `?capability=ai-settings-v1` is; without it the route answers exactly as today, so installed builds see a PDF fail with today's words):

```
{ fileName, contentBase64, mimeType?, accountId?,   // as today; a PDF is accepted
  password?: string                                 // 1–128, a locked PDF's, used once and kept nowhere
  learn?: { relearn?, dateOrder?: 'day_first' | 'month_first', cardOwed?: boolean } }
```

200 answers one of:

| `kind`           | With                                                         | The app                                                                                                               |
| ---------------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| `imported`       | `result: ImportResult` (reconciled, held, failed, duplicate) | shows it as today                                                                                                     |
| `needs_password` | `wrong: boolean`, `message`                                  | asks for the password (§7.3) and sends the same file with `password`                                                  |
| `offer_learn`    | `offer: LearnOffer` (accounts, relearn), `sent: string[]`    | shows the words in `sent` as they are and the account choice; Learn sends the file again with `learn` and `accountId` |

- **Errors** as today, plus `ai_unavailable` (409, with `reason`) and `rate_limited` (429, `Retry-After`) for the learning rate.
- **The words** the app shows for the password are exported to NettKit with the disclosure, the same strings the web renders; every refusal's words come in `message`.
- **Audit**: `app.import_statement` as today, and `app.learn_statement_format`, counts and codes only, never content or a password.
- **The iPhone's side** (theirs to build): the PDF picker, the password sheet (no Keychain saving, §7.3), the learn offer with its account choice and the two hold questions. `docs/ios/API.md` gains these rows when the contract is agreed.
- **MCP** reads text PDFs with saved layouts only. It never learns, and it refuses locked PDFs (§7.3).

## 9. Owner questions

1. **Template sharing.** Per person (built), or shared across people for the same bank layout? Recommendation: per person now; share only templates promoted into code by review.
2. **The disclosure draft.** `AI_DISCLOSURE_FORMATS_DRAFT` (its learning sentences are `LEARNING_SENT`): approve, or change it? It sends less than the earlier draft proposed: PDF text and SMS amounts are masked too, and month and day names with them. For PDFs one phrase doesn't hold literally (§2.2): "part of one sheet of it" can't describe a PDF. Recommendation: one final text with "…part of one sheet of it (Nett reads a PDF's pages, including any text in the file that isn't visible, as one sheet)", which the PDF change's build puts into the draft.
3. **Photos and scanned PDFs.** Every such upload would send the real page, every time. Build it with a one-line "this page goes to OpenAI" confirmation per upload and its own disclosure version, or not at all? Recommendation: build it with the per-upload confirmation.
4. **The rate.** 10 learning calls per person per day.
5. **Locked PDFs** (§7.3). Ask for the password on each upload and keep it nowhere, refuse locked files with words, or keep the password per account? Recommendation: ask each time and keep it nowhere; remembering it on the iPhone alone is a later option.

## 10. Tests for PDFs

- **Synthetic only.** No real statement, name or number. PDFs are written by the tests: a small test-only writer (`packages/core/test/formats/support/pdf-writer.ts`) with positioned text in a standard font, `TJ` runs with kerning as real producers write them, text drawn twice (fake bold), letter-spaced text, hidden text (`3 Tr`), text in white and under a picture, rotated text and turned pages, several pages, a full-page background picture, and locked files (PDF's standard security handler, RC4 128-bit and AES-256). Node 24's default OpenSSL has no RC4, so the writer carries its own (a few lines, test code only); MD5 comes from `node:crypto` and AES from Web Crypto. Every fixture is built from the synthetic statements of `formats/fixtures` (invented banks, merchants, people and numbers); the password is `000000`. The model is always a recorded synthetic answer; no test makes a live call.
- **Core, pure** (`packages/core/test/formats/`):
  - `pdf-table`: positioned items into rows: a blank cell keeps its column; a two-line heading and a group heading merge; numbers go by their right edge, and a wide right-aligned amount under a narrow "Dr" is not a straddle while one whose right edge is within 2 points of a band's edge is; a straddling text item makes its line unclear; fake bold is one item; landscape and turned pages; a watermark and tiny text left out. On 3-page statements: the table heading and its group heading line kept while the address block and a three-cell footer go as furniture; with no repeated heading, an address block on every page and a dated "Generated on" footer, both dropped on every page and none of it glued to a payment; a payment identical on two pages kept by its amount; a full cover page plus page 2's own top block not choosing or hiding the heading; two payment lines with a whole amount and no separators, at the same height on two pages, never dropped because their dates or balances differ; a repeated page-bottom total marked, not dropped; every dropped line reported with the line it followed. Page numbers on a one-page file; a page with no heading carrying the table heading's columns. A property test: shuffling a page's items never changes its rows.
  - `pdf`: the scan, text, hidden-text and mixed cases on each side of each threshold; hidden text on a page that isn't a scan page refusing the file; a short last page over a background picture read as text, but the same page in the middle refused, and a file with no real text page refused; a blank page defined as no text and no pictures; a locked file with no, a wrong and the right password; the page limit refused before any page is read; a picture declared over 16 megapixels, or without a numeric size, refusing the file before PDF.js opens it; an inline picture over the limit failing the read; an inline picture with no size leaving a blank page, refused in the middle and refusing a derived closing at the end; a part PDF.js can't parse failing the read (`stopAtErrors`); `page.cleanup()` after every page and `destroy()` after a failure; a unique word planted in the metadata, an annotation, a form field and an attached file appears nowhere in the table or the request.
  - `apply` and `validate`: a balance line skipped when it checks and held one cent off; a page total skipped only with all its conditions, each one's absence held; a repeated page total with no learned label skipped when it checks; a one-row page total skipped only with the running balance printed; an end marker that is a page total against the real end; **the last-line hole**: a line skipped, a furniture line dropped or a blank page after the last payment refuses a derived closing; an opening line after the first payment, and a closing line before the last, skipped only at the running balance; the same rules on CSV and XLSX.
  - The heading position: a heading past row 60 is not learned; a 3-page PDF whose page 2 holds more rows than page 1 is learned from page 1's heading; a model answer naming page 2's repeat, or another sheet, is refused; for generated tables, the row the sample anchors on is the row `locateHeader` finds (positions, not only labels).
  - Letter-spaced names and month names scrubbed and masked at any offset inside a run ("M R P E R E R A", "N O V"), in every container.
  - **The deterministic repeat**: a synthetic PDF learned once, then a second month of the same synthetic layout read and validated with no model port at all; and the PDF's reading equal to the reading of the same statement as CSV.
  - **Both runtimes**: the `pdf-table` and `pdf` fixtures run under vitest and `deno test` and give the same sheets cell for cell; the globals `unpdf` adds are listed after its first call.
- **Server, no database** (as `learn-off.test.ts` today): `learnStatementFormat` with a PDF under the real `FORMAT_LEARNING`, a recording database and a recording model port: nothing is touched but the refusal's audit, no port is called, and the request builder, passed in as a dependency that records its calls, never runs; the offer answers nothing and reads nothing. The same tests run under `deno test`, the app API's runtime, for a CSV, an XLSX and a PDF. The PDF password appears in no audit detail, error, log line or request: the test searches everything it captured.
- **Database** (`packages/server/test/db/formats/`; each file makes its own users with `createTestUser()` and removes them in `afterAll`, no fixed ids, no order between tests, run with two shuffle seeds): with the switch off, `submitStatement` gives the same result and rows as `importStatement` for a CSV, an XLSX, a text PDF and a scan, and calls no port; a PDF learned end to end and its next month imported with no call; a locked PDF; a scan refused; a PDF read with a saved layout while the switch is off.
- **App API**: without the capability, the route answers exactly as today (its frozen fixtures); with it, each answer of §8.4, every limit and error; MCP refusing a locked PDF.
- **End to end** (web, against a model double): a synthetic text PDF learned and then imported; a locked PDF opened in Chromium with password saving on, after which the profile has kept no password; a file just under 5 MiB refused with clear words, not a server error.

**Each guard has a test that fails when the guard is broken** (the mutant it must kill):

| Guard                                                         | Broken by                                                                                                           |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Off: `learnStatementFormat` refuses first                     | the switch checked after the file is read, or not at all                                                            |
| Off: `submitStatement` is `importStatement`                   | the offer reachable with the switch off                                                                             |
| Off: a PDF opened only with a saved PDF layout or learning on | the saved-layout condition dropped                                                                                  |
| A balance line                                                | "any balance" instead of "the running balance"                                                                      |
| A page total                                                  | each of its five conditions removed, one at a time; a one-row total skipped without the running balance             |
| No derived closing after a skip                               | the refusal removed                                                                                                 |
| Furniture                                                     | the heading block, the first page's lines above it or a line with an amount not exempt; a dropped line not reported |
| A straddling item                                             | the unclear line read instead of held                                                                               |
| The reader version                                            | not compared by apply, or left out of the layout key                                                                |
| The heading position                                          | the sample searching the whole sheet, or learning reading from the model's row                                      |
| Hidden text                                                   | a page showing and hiding text read as text                                                                         |
| Letter-spaced words                                           | the run of single letters not joined                                                                                |
| The password                                                  | reaching an audit row, a log line, an error or a request                                                            |
| Limits                                                        | the page count checked after pages are read; the picture scan skipped                                               |
| Scan or text                                                  | the exception page allowed before the last page; a file with no text page read                                      |
| The page loop                                                 | `cleanup()` or `destroy()` left out (the test watches both)                                                         |
| A summary line mid-table                                      | an opening taken by `??=`, or a closing by `=`, without the check                                                   |
| Furniture by identical text                                   | masked instead of unmasked comparison, or the page-number exemption widened to any number                           |
