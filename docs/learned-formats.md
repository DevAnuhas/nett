# Learned formats: statements and SMS from any bank (design)

Nett reads ComBank and Sampath with hand-written plug-ins (ARCHITECTURE §4). Every other bank is manual today. This design lets AI learn a bank's statement layout or SMS wording **once**, as a template, and lets code read every later file or message in that format deterministically, without AI. The decision is [D-131](DECISIONS.md#d-131-learned-formats-ai-proposes-a-template-code-reads-and-checks-every-file).

Nothing is sent until the owner approves a new disclosure (§2.5). Until then the code is complete, tested with recorded synthetic model answers, and switched off.

PDF statements and photos of statements (§2.2, §2.4, §7) are designed here and not built yet. How they are read is [D-135](DECISIONS.md#d-135-pdf-statements-and-photos-the-text-layer-like-a-spreadsheet-pages-only-after-a-confirmation); whether photos are read at all waits for the owner (§9).

Contents: §1 the engine · §2 what is sent · §3 templates and storage · §4 validation · §5 SMS confidence · §6 limits · §7 files and runtimes · §8 the flows · §9 owner questions · §10 tests for PDFs and photos.

## 1. One engine: learn, apply, check, then the existing pipeline

| Step         | Who               | Input                                       | Output                                     |
| ------------ | ----------------- | ------------------------------------------- | ------------------------------------------ |
| **Learn**    | the model, once   | a minimised example (§2)                    | a template proposal (strict schema)        |
| **Resolve**  | code              | the proposal, the real file, the account    | a template, or a refusal                   |
| **Apply**    | code, every time  | a saved template and a file or message      | a `ParsedStatement` or a `ParsedSms`       |
| **Validate** | code, every time  | what Apply produced, and the file           | pass, or the exact mismatch (§4)           |
| **Write**    | the existing code | a validated `ParsedStatement` / `ParsedSms` | `importStatement` / `ingestSms`, unchanged |

1. **The model never produces ledger rows.** It answers which column holds the date, which holds money out, where the opening balance is printed. Code reads every value from the real file with that map. The one exception is a photo or a scan (§2.4): there is no file to read values from, so the model's reading of the page stands in for it, and only the checks of §4, stricter for pages, stand between a misread and the ledger.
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

The same request as §2.1. Code turns the PDF's text layer into one sheet of rows and cells (§7.1), `statementSample` takes the same rows from it, and `maskValues` and the name scrub run unchanged; the request's container is `pdf_text`. A repeat is read by code alone, as a spreadsheet is (§7.1).

- **Only text the page shows is read**: horizontal text inside the page. Text drawn invisibly (the hidden layer a scanner's OCR adds) makes the whole file a scan (§7.2), never a text PDF. Rotated text (a diagonal "COPY" watermark), text outside the page and text under 2 points tall are left out.
- **Never read, never sent**: the file's metadata (title, author, producer), annotations, form fields, links, bookmarks and attached files.
- **A locked PDF** is opened with the password the person types for that upload (§7.3, owner question 5). The password is used once in memory and goes nowhere: not to OpenAI, not to the database, the logs, the audit or the stored file.

**Does the drafted disclosure cover it, word for word?** `LEARNING_SENT.statements`, checked sentence by sentence against what the PDF request would send:

| The draft says                                                                                       | For a text PDF                                                                                                       |
| ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| "the kind of file it is"                                                                             | holds: `pdf_text`                                                                                                    |
| "and part of one sheet of it"                                                                        | **does not hold literally**: a PDF has pages, not sheets. Nett reads its pages as one sheet, so a reader can't know. |
| the heading row, up to 10 rows above and 8 after; else the first 19 rows                             | holds: the same `statementSample` on the rows code built                                                             |
| at most 12 columns and 60 characters a cell                                                          | holds: the cells are code's, cut the same way                                                                        |
| every email address, number and month or day name replaced                                           | holds: the same `maskValues`                                                                                         |
| "The other words are sent as the bank printed them", merchants, people's names, the person's address | holds, because only text the page shows is read (above); a file with a hidden text layer is never read as text       |
| the owner's name words of three letters or more removed                                              | holds: the same scrub                                                                                                |

So one phrase needs a change before the owner approves the draft. Proposed (owner question 2): "…and part of one sheet of it (Nett reads a PDF's pages as one sheet)." Nothing else changes, and no new disclosure version is needed: the draft is not approved, shown or consented to yet.

### 2.3 SMS (`SmsTemplateRequest`, the SMS change)

One message, after one-time codes and security messages are dropped, masked as in §2.1, with its sender's name. Detail in that change.

### 2.4 Photos and scanned PDFs (designed, not built; the owner decides, question 3)

A photo or a scanned PDF has no text to mask. Its picture is the only way to read it, and the picture carries real amounts, balances, the account number, the name and address as printed. Three ways to read it:

|                         | (a) The model reads the picture                                                          | (b) OCR on Nett's servers, then as a spreadsheet                                                                                                                    | (c) OCR on each device, then as a spreadsheet                                                                               |
| ----------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| **Leaves Nett**         | every page's picture, on every upload; then, for a new layout, the masked sample of §2.1 | the masked sample of §2.1, for a new layout only                                                                                                                    | the masked sample of §2.1, for a new layout only (the device sends Nett positioned words, not the picture)                  |
| **Reads a phone photo** | well: handles a tilted, curved or unevenly lit page                                      | poorly without deskewing and perspective correction; digit errors and lost columns are common, so most photos would be held                                         | iPhone (Apple's Vision): well. Web (Tesseract in the browser): poorly. The same photo reads on one and is held on the other |
| **A repeat**            | a picture is read again on every upload (no layout call)                                 | free, in principle; in practice OCR noise in the heading row ("Descripti0n") misses the saved layout and asks for a new one                                         | as (b), and the two devices' readings of one heading differ, so a layout learned on one misses on the other                 |
| **Runs where**          | both runtimes: the call is waiting, not computing                                        | Node only: OCR takes seconds of CPU a page, and an Edge Function gets 2 s of CPU a request, so the iPhone's uploads (the app API is an Edge Function) can't have it | each device; the web needs a 10–20 MB OCR download in the browser                                                           |
| **Cost**                | about USD 0.001–0.003 a page (below)                                                     | no model cost; a 30 MB OCR engine and its language data in the web bundle, and seconds of function time a page                                                      | no model cost; two OCR integrations to build and keep level                                                                 |
| **Build**               | small: the page goes to the model, the reading becomes a table, then everything of §3–§4 | large: OCR packaging, image clean-up, a second table builder tuned to OCR words                                                                                     | large, split across two codebases                                                                                           |

**Recommendation: (a).** It is the only one that reads real phone photos well, works the same on the web and the iPhone (the owner's rule that both have the same features), and needs no OCR engine in either runtime. What it costs: the real page leaves Nett on every upload, so it needs its own disclosure version and a confirmation each time; and the model, not the file, produces the values, so the checks must be strong enough to catch a misread (§4: a page needs a running balance, or printed totals both ways as well as the opening and closing). (c) on the iPhone alone stays possible later as an addition that sends less, but not as the only way, since the web would not match it.

**What leaves Nett with (a)**, exactly:

1. **The reading call**, one per page (`ai_calls.kind = 'statement_page'`): the page's picture and the fixed instructions, nothing else. No file name, no account, no bank, no other payment, no history. A photo goes as the JPEG it was, with every metadata segment removed first (location, camera, time, thumbnails: §7.4); a scanned PDF's page goes as a picture Nett takes out of the file, never the file itself, so its metadata never goes. The picture shows everything printed on the page.
2. **The layout call**, only when no saved layout matches the reading: the §2.1 request, built from the model's reading of the pages exactly as from a spreadsheet (masked, the owner's name words removed). A layout learned from pictures is saved for pictures only (`page_image`, §3.2); a later photo of it needs the reading calls but no layout call.
3. **Every call** is `store: false`, under the gate, the rate, the reservation and the cap of §6, as every Nett call is (docs/ai.md).

**Cost.** OpenAI counts a picture in 32-pixel patches; at `high` detail a picture is cut down to at most 2,500 patches, times a per-model multiplier (1.2 for GPT-6 Luna's siblings; Luna's own is not listed yet, so the reservation assumes 2 until it is). A page is then at most 3,000 input tokens at 1.2, or 5,000 at the assumed 2, plus the instructions (USD 0.0003–0.0005 at Luna's USD 0.10 a million) and its reading about 1,500–4,000 output tokens (USD 0.0008–0.002 at USD 0.50 a million). A five-page statement is about USD 0.01. GPT-6 Luna takes image input (OpenAI's model page, checked 10 December 2026). The authorized launch check, not this design, measures the real numbers.

**The per-upload confirmation is enforced by the server, not only shown.** Before anything about the pictures is sent, the upload comes back as "these pages need OpenAI" with the page count, the file's fingerprint (sha256 of what Nett would store, §7.5) and the version of the disclosure in force. The person's "Send" re-submits the same file with `pageConsent: { fingerprint, disclosureVersion }`. The server sends only when both match: the bytes it was just given hash to that fingerprint, and the version is the current one. A consent for one file can't send another, and a consent given under older words sends nothing. Pictures Nett already read (the same photos again, §7.5) need no confirmation, because nothing is sent.

**Its own disclosure version and its own key.** Reading pages runs only while all of these hold (`pageReadingOn()`, beside `formatLearningOn()`): format learning is on (§2.5: the same switch, so off is off for pages too); a second frozen switch `FORMAT_LEARNING.readsPages` is on, so pages can be stopped alone, for cost or quality, without a new disclosure; and the current `AI_DISCLOSURE` is approved, not a draft, says `readsPages: true` and is at least the pages version. The draft is `AI_DISCLOSURE_PAGES_DRAFT` (`approved: false`, version `<date>-draft`): the learned-formats draft plus the sentences below, never shown or consentable until the owner approves it and it becomes `AI_DISCLOSURE`, and then people agree again.

**Draft words, for the owner** (product words are the owner's; question 3):

- Added to what Nett sends (`PAGES_SENT`):
  - "When you import a photo of a statement, or a PDF that is a scan, Nett asks you each time before it sends anything. If you agree, Nett sends a picture of each page to OpenAI to read its rows. It sends the pictures without the photo’s location, camera details or file name, and nothing else with them: not your account, your bank or your other payments."
  - "A page shows everything printed on it, so OpenAI sees its amounts, balances, dates and account number, the names of people you paid or who paid you, and your name and address."
  - "Nett checks every row it gets back against the balances printed on the page and imports nothing that doesn’t add up. A photo you already imported is never sent again. The first time Nett sees a layout in a photo, it also learns the layout, as for a file."
- What Nett leaves out, its first item scoped: "From what Nett supplies, except the pages of a photo or scan you agree to send: account and card numbers, balances, phone numbers, and the numbers in bank references. One-time codes and security messages."
- The introduction, one sentence added: "When you agree each time, it also reads photos and scans of statements."
- **The confirmation**, shown on every upload of a photo or a scan, before anything is sent:
  - Title: "Send 2 pages to OpenAI?" (one page: "Send this page to OpenAI?")
  - Body: "Nett can’t read a photo or a scan by itself. OpenAI reads each page into rows, so it sees everything printed on it: amounts, balances, your account number, and your name and address. Nett removes the photo’s location and camera details first, and checks every row against the balances printed on the page."
  - Buttons: "Send 2 pages" and "Don’t send". Declining stores nothing and sends nothing.

### 2.5 The gate stays shut until the owner approves the words

The approved disclosure (`AI_DISCLOSURE`, version `2026-12-09`) promises Nett never sends "balances, raw bank messages". Masked examples are still bank messages and statement rows, so:

- **The switch** is `FORMAT_LEARNING.enabled` (`packages/server/src/formats/config.ts`), **false**, and frozen.
- **It cannot turn on by itself.** `formatLearningOn()` is true only when the switch is on **and** the current `AI_DISCLOSURE` is approved, is not a draft, says it covers learning (`learnsFormats: true`) and is at least the learned-formats version. A later disclosure that drops the learning words cannot keep learning on. Unit tests hold each condition.
- **The draft** is `AI_DISCLOSURE_FORMATS_DRAFT` in `packages/core/src/ai-disclosure.ts` (`approved: false`). It adds the learning sentences, `LEARNING_SENT` (the one source the web's learn step renders as it is), and keeps every approved sentence word for word except two that learning would make untrue: what is never sent no longer lists raw bank messages, and no longer says the profile name is never sent (a statement or message carries it as the bank printed it). It is not exported to the iPhone app and is not shown to anyone until it is approved and becomes `AI_DISCLOSURE`; people then agree again, as for any new version (docs/ai.md §8).
- **Off means today.** An unknown statement is `failed` with `unsupported` and today's words ("This file is not a statement Nett can read yet."); the app API's frozen fixture for an unreadable file is unchanged. No offer reads anything, no model call is made, and no request is built. One change reaches every import, switch on or off: an answered hold is hidden (§8.1, step 5).
- **Off, for PDFs and pictures**, path by path:
  - **A text PDF** is opened only when the person has a saved PDF layout (learned while learning was on), and then read by code alone, as a saved CSV layout is read today with the switch off. Otherwise it is not opened at all and fails exactly as a PDF fails today, so for everyone who never learned a PDF layout nothing changes. The web's picker takes PDFs only while learning is on or a saved PDF layout exists, and photos only while reading pages is on.
  - **A locked PDF** is not opened, and no password is asked for, unless it would be read (above).
  - **A scan or photos**: no reading call, no layout call, no confirmation offered. A scan fails exactly as a PDF fails today; photos are not taken (the web doesn't offer them, and the app API answers them with today's failed import and words). With learning on but `readsPages` off, or under a disclosure without `readsPages`, the same.
  - **The use-cases.** `submitStatement`, the one entry the web and the app call (§8.5), is today's `importStatement` while the switch is off: a test holds its result equal to `importStatement`'s for every kind of file. `learnStatementFormat` and `readStatementPages` refuse `ai_unavailable` off as their first step, before they read the file, touch the database (their one audit row aside), reserve anything or build a request. The request builders are only reachable after that step. §10 lists the tests that prove it.

## 3. Templates

### 3.1 Scope: per person now, shared later (owner question 1)

- **Built: per person.** `nett.learned_formats` is an owner table under RLS, like every other. A template learned from one person's file reads only that person's files.
- **Proposed for later: shared layouts.** A template holds layout only (header labels, column positions, the date format, label words, SMS literal wording), never a value. Sharing it across people for the same bank would mean the second person's first file needs no model call. The risk: anyone can upload a crafted file, so a shared template must not be trusted because one person's file validated. Recommendation: share only templates promoted by review into code (a "learned" plug-in in `packages/core/src/parsers/learned/`, data plus fixtures), the way a bank is added today.

### 3.2 The statement template (`StatementTemplate`, `packages/core/src/formats/statement-template.ts`)

```
schema 1
container        csv | xlsx | pdf_text | page_image, and the CSV delimiter
reader           pdf_text and page_image only: the version of what made the table (§7.1, §7.4)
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
- **PDF and picture layouts also carry their reader** (`reader`, in the layout key too). A template's column numbers count the cells code made, so they mean something only for the code that made them: the PDF reader's version (`pdf-1`, §7.1) or the page-reading prompt's (`page-1`, §7.4). A change that moves any cell of any fixture bumps it, and a template of an older reader is never read: the file is unknown again and is offered for learning, never misread. No PDF or picture template exists yet, so this adds a field without a schema change.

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
| `call_id`                  | the `ai_calls` row of the learning call (never a page-reading call)          |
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

**Page breaks, for every container (designed with PDFs).** A multi-page statement prints lines at its page breaks that are not payments: a balance brought or carried forward, a total for the page. Today each holds the import (`unread_row`). Two rules let them through, and only when they check:

- **A balance line**: a line with a balance and no amount is skipped when its balance equals the running balance at that point (the opening plus every row before it, in the statement's order), and held as today when it doesn't. So "Balance B/F 12,000.00" is skipped only if 12,000.00 is what the rows above add up to. Spreadsheet exports with such lines benefit too.
- **A page total**: a line with no date whose money out and money in (or, with one amount column, whose amount) equal the sums of the rows since the table started or since the last such line is skipped. An end marker on such a line ("Total for page 1") ends the table only when no dated payment follows it; otherwise it is a page total, checked the same way, and a line that doesn't add up holds as today ("a payment after the end of the table").

Both only turn holds into checked skips: a line that is skipped can't carry a payment (it has no amount, or no date and exactly the sums above it).

**Pages read from pictures prove more.** For a `page_image` table (§2.4) the values are the model's reading, not the file's, so `unverifiable` asks more: a running balance printed on every payment row, or the opening, the closing and both printed totals (money out and money in). With a running balance, a misread amount passes only if the same misreading reaches that row's balance and every balance after it; with both totals, it must also cancel out within its own side. Dates can't be proven by arithmetic: they must still read, be in order and fall inside the printed period (`bad_date`, `date_order`, `outside_period`), and owner question 3 asks whether to show the rows before importing.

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

**PDFs and pictures.** A text PDF's layout call is a statement layout call like any other: the same rate, gate and reservation (learning a PDF layout and a spreadsheet layout share `learnsPerDay`). Reading pages adds its own calls and limits, each checked before anything is sent; nothing is ever sent for part of an upload.

| Limit                                          | Value (proposed)                                                                                                                 | Over it                                                                                                                                                    |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| File size                                      | as today: 10 MB on the web, 5.25 MB decoded through the app API                                                                  | refused before reading, today's words                                                                                                                      |
| Pages in a text PDF                            | 25 (`PDF_LIMITS.maxPages`), checked before any page is read                                                                      | "This PDF has more than 25 pages. Download one month at a time."                                                                                           |
| Pages in one picture upload (photos or a scan) | 8 (`maxPagesPerUpload`)                                                                                                          | "Nett reads up to 8 pages at a time. Import the statement in parts."                                                                                       |
| A photo                                        | JPEG, upright, at most 8,000 pixels a side                                                                                       | "Send the photo as a JPEG." (the web and the iPhone convert and turn photos upright before upload, so only other clients see it)                           |
| A scan's page                                  | one picture covering most of the page, at most 16 megapixels                                                                     | "Nett can't read this scan. Take a photo of each page instead."                                                                                            |
| Pages read per person                          | 20 in any 24 hours (`FORMAT_LEARNING.pagesPerDay`), calls in flight included, under the per-owner rate lock, like `learnsPerDay` | the whole upload is refused when its pages don't all fit: "Nett read 20 pages for you in the last day. Try again in 3 hours, or add the payments by hand." |
| The gate and the cap                           | as every call (§6.2, §6.5)                                                                                                       | `ai_unavailable` with its reason and today's words                                                                                                         |

- **Reserve before the call, per page.** In the first short transaction, every page's `ai_calls` row (`kind = 'statement_page'`) is reserved under the page rate, and every page's spend under the cap, before any picture is sent. A page call's ceiling is its own, not the long-context ceiling every call reserves today (USD 0.265): the picture at most 2,500 patches times the assumed multiplier, the instructions, and `maxOutputTokens` (8,000) of output, about USD 0.005. So eight pages in flight hold about USD 0.04 of the USD 5 daily cap, not USD 2.12. `reserveLiveBudget` takes the ceiling as an argument.
- **Lost calls** settle at an estimate, as today, but a picture's input is its patch ceiling, not its size in bytes (the byte rule would count a 3 MB photo as a million tokens).
- **Calls in parallel, bounded.** At most 4 pages are read at once, each under its own timeout (45 s, proposed). A page that times out or fails fails the upload: nothing is imported, the pages already read are settled and their reading kept with the file (§7.5), so trying again sends only the pages that failed.
- **The wall clock.** The app API is an Edge Function, which must start answering within 150 s: 8 pages at 4 at a time, 45 s each at worst, then one layout call of 20 s, fit. The web's import action gets `maxDuration` 300.

## 7. Files in both runtimes

| Format                | How it is read                                                                                                                                                  | Node (web) | Deno (functions)                                |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | ----------------------------------------------- |
| CSV (`,` `;` tab)     | Nett's RFC 4180 reader (`parseCsv`), the delimiter detected from the first lines                                                                                | yes        | yes                                             |
| XLSX / ODS            | SheetJS from bytes, after `checkZip` (as Sampath); hidden sheets left out; parsed once per import (while learning is on, the upload's offer reads it once more) | yes        | yes                                             |
| PDF with a text layer | designed: `unpdf` (PDF.js built for serverless runtimes), its positioned text made into one sheet (§7.1)                                                        | yes        | yes (npm specifier, as `postgres`)              |
| Scanned PDF, photo    | designed: the model reads each page's picture (§2.4, §7.4); the picture is taken out of a scan by `unpdf`, a photo is sent as its JPEG                          | yes        | yes (a scan's pages within the CPU limit, §7.2) |
| Legacy `.xls`         | refused, as today                                                                                                                                               | —          | —                                               |

`core/formats/read.ts` is where the PDF reader joins; today a PDF is refused there, so a PDF of an unknown bank fails exactly as before.

Learning runs where the web runs (Node) today: it needs the model and the person's answers in one place. The MCP and app API import paths read saved templates (deterministic) in both runtimes, and the app API already takes the account a file is for. With PDFs and pictures the app API gains learning too, in Deno, so the iPhone matches the web (§8.5): a model call waits rather than computes, so it fits an Edge Function's CPU, and both adapters call the same use-case.

### 7.1 Reading a text PDF as a table (`core/formats/pdf.ts`, `pdf-table.ts`)

**The library: `unpdf`, pinned exactly at 2.2.3.** MIT, no dependencies, 2.5 MB unpacked; it ships a build of Mozilla's PDF.js (Apache-2.0) made for serverless runtimes: no `node:*`, no worker, no canvas. It runs in Node 24+ (the repo's floor) and in Deno through an `npm:` specifier, as `postgres` does. It gives positioned text (`extractTextItems`: text, x, y, width, height, font size), a measure of each page (`inspectPages`: visible text, invisible text, image coverage), page pictures as raw pixels (`extractImages`), and opens a locked file with its password. 2.2.3 has all of these; 3.0.0 came out on 7 December 2026 and waits until it has been out a fortnight and passed its own review. Rejected: `pdfjs-dist` itself (37 MB, needs its legacy build and worker set up per runtime; `unpdf` is that work done), `pdf-parse` (old PDF.js, Node only), `pdf-lib` (writes PDFs, can't extract text), and sending the PDF to OpenAI (it would send the whole file, unmasked).

**Untrusted files.** Every PDF is the person's upload and is treated as hostile: the size limit first, then the page count against `PDF_LIMITS.maxPages` before any page is read, `maxImageSize` 16 megapixels so a declared picture can't allocate gigabytes, `isEvalSupported: false`. Attachments, form fields, annotations and metadata are never asked for. PDF.js runs no scripts. A parse can't be stopped midway, so a pathological file ends at the platform's limit (Vercel's duration, the Edge Function's 2 s of CPU), which bounds the cost to the uploader's own request.

**Text runs into rows and cells**, pure and deterministic (`pdf-table.ts`, tested on positioned items without any PDF):

1. **Items**: each page's text items with their position and size. Left out: empty items, text outside the page, rotated text (a watermark), text under 2 points. A page turned by `/Rotate` has its items turned back first, so a landscape statement reads left to right.
2. **Lines**: items whose baselines are within half the page's typical font size form one line, top to bottom, each line's items left to right.
3. **Cells by gaps**: within a line, items closer than about two spaces join into one cell (with a space when they are a word apart).
4. **Columns from the table's own heading.** A _label line_ is a line of three or more cells with no number. Each label line sets the columns for the lines under it until the next label line: each heading cell owns the band from halfway to its left neighbour to halfway to its right one. Every line under it is cut into those bands, each item going to the band its middle falls in, so a blank money-out cell stays blank and the money-in amount keeps its column. A label line directly under another (a heading printed on two lines, "Value" over "Date") is merged into it, cells joined where they overlap. Lines above the first label line on a page keep their gap cells, in order: they hold the statement's labels ("Account Number: …"), read by `valueForLabel` as in a spreadsheet. A page with no label line of its own carries over the previous page's widest heading.
5. **Pages into one sheet**, in page order. A heading repeated on every page is already skipped by apply (`regionOf`).
6. **Page furniture**: a line whose text, with every number masked, appears on two or more pages at about the same height (the bank's address block, "Page 2 of 3", "This is a computer generated statement") is dropped everywhere, except where it first appears above page 1's first label line, where it may carry a label. A line with an amount in it (a number with two decimals) is never furniture: balance lines and page totals go to the checks of §4. On a one-page PDF nothing repeats, so a line that is only a page number ("Page 1 of 1", "1/1", "- 1 -") is dropped by its shape.
7. **Totals**: a closing "Total" line after the last payment is an end marker with `labels.totalOut`/`totalIn`, checked by `totals` (§4); page totals and balances carried between pages are the page-break rules of §4.

The reader is a judgement about layout only, never about values: a wrong cut puts an amount in the wrong column, which the running balance, the opening and closing or the totals then refuse. What it can still get wrong is text: a footer under the last payment of a one-page PDF with no end marker between them, landing in the description column, is joined to that payment's description, as a carried-over description is in a spreadsheet. The reader's version (`pdf-1`) is saved with every PDF layout (§3.2).

**A later PDF of the same layout** is read the same way, by the same code: `readStatementTable` makes the sheet, no plug-in reads it, `activeStatementTemplates` gives the saved layouts, `applyStatementTemplate` matches the same container, reader and heading row and reads every row, and `validateLearnedStatement` runs every check of §4 before `importStatement` runs its own. No model, no request.

**Costs to check while building**: the Edge Function bundle (20 MB limit; the app and MCP functions gain about 2 MB of PDF.js) and its CPU (2 s a request: a synthetic 25-page statement is timed in Deno, and the app API's page limit for PDFs is lowered if it doesn't fit).

### 7.2 Telling a scan from a text PDF

`inspectPages` measures every page: how much text it shows, how much text it hides, and how much of it is pictures. Each page is then one of three kinds:

- **A picture page**: it hides text (a scanner's OCR layer under its picture: someone's OCR, not what the bank printed, so never read), or pictures cover over half of it and it shows fewer than 40 characters (a scan with a stamp on it).
- **A blank page**: no text and almost no picture (a blank last page). Left out.
- **A text page**: any other page that shows text.

The file is a **text PDF** (§7.1) when every page is a text page, a **scan** (§2.4, §7.4) when every page is a picture page, and refused when it has both: "Some pages of this PDF are pictures and some are text, so Nett can't read it. Import the PDF your bank sent, or photos of every page." The thresholds are constants with tests on each side of them. Taking a scan's pictures out costs CPU (PDF.js decodes them in JavaScript), so through the app API a scan's page count is limited to what fits 2 s of CPU, measured while building; photos cost none of it (§7.4).

### 7.3 Locked PDFs (owner question 5)

Sri Lankan banks often lock e-statements with a password such as the national ID number or a date of birth. Three ways:

|                                                                                                    | For                                            | Against                                                                                                               |
| -------------------------------------------------------------------------------------------------- | ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| **Ask for the password on each upload, use it once, keep it nowhere** (recommended)                | the statement imports as it came from the bank | the person types it every time; Nett briefly holds a secret that is often their ID number                             |
| Refuse with words: "This PDF is locked with a password. Save a copy without it, then import that." | Nett never sees the password                   | on an iPhone there is no easy way to save an unlocked copy; most bank PDFs would be refused                           |
| Keep the password per account so later files open by themselves                                    | no typing after the first time                 | Nett would store a secret that is often the person's ID number, for every account; a breach leaks it. Not recommended |

**Recommended, in detail.** An upload of a locked PDF comes back "needs a password" (nothing read, nothing stored). The person types it; the same file goes again with `password`. The server opens the file with it in memory, reads it as any PDF, and drops it. It never reaches OpenAI, the database, the audit, a log or an error message, and the stored original is the file exactly as uploaded, still locked. A wrong password comes back "That password didn't open this PDF.", and the per-minute write limit bounds retries. A password is never asked for while learning is off and no saved PDF layout exists (§2.5). Remembering it in the iPhone's Keychain on the device, so Nett's servers still never keep it, is a later option for the owner.

Draft words: "This PDF is locked with a password. Enter it to import the statement. Nett uses it once to open this file and doesn't keep it." Field: "PDF password". Button: "Open".

### 7.4 Pictures of pages (`core/formats/page-image.ts`, `jpeg.ts`, `image-pdf.ts`)

- **A photo is sent as its own JPEG**, with no decoding: code walks the JPEG's segments, reads its size and orientation, and removes every metadata segment (EXIF with its location, camera and time, XMP, thumbnails, comments, colour profiles), keeping only what draws the picture. A photo must be upright with no orientation tag left to apply; the web (`createImageBitmap` with the file's orientation, then a canvas) and the iPhone turn photos upright and save JPEG before upload, which also drops their metadata a first time. Photos go to the model at `high` detail.
- **A scan's page** is taken out as pixels (`extractImages`), turned by the page's `/Rotate`, shrunk to fit 2,500 patches (a box filter in code), and encoded as PNG with the runtime's own `CompressionStream`: no image library in either runtime. A page must be one picture covering most of it; a page made of tiles is refused (§6).
- **The reading call** (`FormatModelPort.readStatementPage`, `contracts-formats.ts`, pinned like the layout request): the picture and fixed instructions (`page-1`) asking for every line of the page as printed, the table's rows with one cell per column of its heading and an empty cell where the row prints nothing, and nothing interpreted (no sums, no corrected numbers). Strict schema: `{ legible, rows }`, at most 120 rows of 16 cells of 200 characters. Text on the page is data, never an instruction. `legible: false`, or an empty reading, fails the upload: "OpenAI couldn't read page 2 clearly. Take the photo again flat, straight and in good light."
- **The reading becomes a table** (`core/formats/transcript.ts`): the pages' rows one after another as one sheet (`container: 'page_image'`, `reader: 'page-1'`), furniture dropped by the masked-repeat rule of §7.1 (without heights), then exactly the flow of a spreadsheet: saved layouts, else the layout call (§2.4), then §4 with its stricter rule for pages.

### 7.5 What is stored, and for how long

| Upload                           | Stored as                                                                                                                                                            | Kept                                                                                    |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| A text PDF                       | the file as uploaded, like any statement file: `originals/<owner>/statements/<yyyy>/<uuid>.pdf`                                                                      | as every statement file: until Start over or account deletion (§3.4, ARCHITECTURE §8.6) |
| A locked PDF                     | the file as uploaded, still locked; never the password                                                                                                               | the same                                                                                |
| A scanned PDF                    | the file as uploaded                                                                                                                                                 | the same                                                                                |
| Photos                           | one PDF of the photos as Nett sent them (metadata removed), one page each, made by `image-pdf.ts` with no dates or ids in it, so the same photos make the same bytes | the same                                                                                |
| The model's reading of the pages | with that file's `originals` row (`parse.pages`, at most 256 KB, with the reader's version)                                                                          | with the file                                                                           |

- **Why one file for several photos.** An import has one original, and after a failed Start over removal the storage sweep (D-119) deletes every older object of that owner that no `originals` row names; a second object per page would be such an object, and would go while its import lives. Packing the photos into one image-only PDF keeps every existing rule as it is: one fingerprint, one path, duplicate detection (the same photos again are the same bytes), and a file the person can open as the pages they sent. From then on a photo upload is a scan.
- **Why keep the reading.** Answers to a hold (which account, day first or month first, a card's direction), learning a layout again, and the same photos imported again all reuse it: a page is sent to OpenAI once, ever. The reading holds the same figures the page does and the same ones `statement_rows` hold once imported, under the same owner-only RLS.
- **Nothing is stored before the person says Send**: while learning is on, declining, a refused limit and a locked file without its password store nothing (with learning off, every file is stored and fails as today). A failed reading after Send stores the file as a failed import, as a failed spreadsheet is stored today, with the pages that were read.
- **Removal**: Start over wipes the `originals` rows and removes the owner's files after the commit; account deletion cascades the rows and removes the owner's files, then the sweep catches anything left. Every call asks OpenAI not to store it (`store: false`), as every Nett call does; OpenAI's API data terms are the same as for every call (docs/ai.md).
- **Not stored anywhere**: the PDF password, the PNG pictures made from a scan's pages, and the layout request (as today).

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
2. **One read of the file** (`readStatementTable`): locked → comes back "needs a password" (§7.3), and every later step of this upload re-sends the file with it; the web keeps it in the form's memory for this upload only, never in storage or a URL. A scan → §8.4. Pages of both kinds → refused (§7.2). A text PDF → one sheet (§7.1).
3. **Then exactly §8.1**: plug-ins (none reads a PDF today), the saved layouts of the same container and reader, the offer while learning is on (the same `LEARNING_SENT` words and the account choice), learning, the answers to dates and card direction, and the account a file names or the person picks.

### 8.4 A photo or a scanned PDF (designed; the owner decides)

1. **Choose**: up to 8 photos (the web takes JPEG, PNG and HEIC where the browser can open it, and turns each upright into a JPEG before upload), or a PDF that turns out to be a scan.
2. **Before asking**: the limits (§6); then the fingerprint of what would be stored (§7.5). The same photos or scan already imported and reconciled → `duplicate_file`, nothing sent. Already read (a kept reading) → no confirmation and no call: straight to step 5.
3. **Ask** (nothing stored, nothing sent): the confirmation of §2.4 with the number of pages it would send and "Which account is this statement for?". Don't send → nothing happens.
4. **Send** (`formats.readStatementPages`, outside any transaction around the calls, like learning): the switch and the gate first; then one short transaction (the account, the consent's fingerprint and version, the page rate, every page's `ai_calls` row and spend reserved); the reading calls, at most 4 at once, no connection held; one transaction settling each; one transaction storing the file and the reading (§7.5).
5. **Read the table**: saved picture layouts first (no layout call), else the layout call with the masked sample (§2.4), then everything of §8.1 steps 4–5 and §4 with the stricter rule for pages. Answers to a hold reuse the kept reading: nothing is sent again.

### 8.5 The app API: the same features on the iPhone

The owner's rule is that the web and the iPhone app have the same features, so the app API gets PDFs, pictures, learning and the confirmation together with the web, and the iPhone owner builds the app's side against this contract (`apps/ios` and `docs/ios` are theirs). Both adapters call **one** use-case (`formats.submitStatement`), so the web and the app can't drift: it reads the file once and answers what happens next.

`POST /v1/imports?capability=statement-files-v1` (the existing route, opted in the way `?capability=ai-settings-v1` is; without it the route answers exactly as today, so installed builds see a PDF or a photo fail with today's words):

```
{ fileName, mimeType?, accountId?,
  contentBase64?                          // a CSV, XLSX or PDF, as today
  pages?: [{ contentBase64 }]             // or 1–8 upright JPEG photos, one per page
  password?: string                       // 1–128, a locked PDF's, used once and kept nowhere
  learn?: { relearn?, dateOrder?: 'day_first' | 'month_first', cardOwed?: boolean }
  pageConsent?: { fingerprint, disclosureVersion } }
```

Exactly one of `contentBase64` and `pages`. 200 answers one of:

| `kind`           | With                                                         | The app                                                                                                               |
| ---------------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| `imported`       | `result: ImportResult` (reconciled, held, failed, duplicate) | shows it as today                                                                                                     |
| `needs_password` | `wrong: boolean`, `message`                                  | asks for the password (§7.3) and sends the same file with `password`                                                  |
| `offer_learn`    | `offer: LearnOffer` (accounts, relearn), `sent: string[]`    | shows the words in `sent` as they are and the account choice; Learn sends the file again with `learn` and `accountId` |
| `confirm_pages`  | `pages`, `fingerprint`, `disclosureVersion`, `accounts`      | shows the confirmation (§2.4) and the account choice; Send sends the same pages with `pageConsent` and `accountId`    |

- **Errors** as today, plus `ai_unavailable` (409, with `reason`) and `rate_limited` (429, `Retry-After`) for the learning and page rates, and `payload_too_large` over 5.25 MB decoded (all pages together; the app shrinks each photo to about 1,400 × 1,800 pixels, a few hundred KB, which is all `high` detail uses).
- **The words** the app shows for the confirmation and the password are exported to NettKit with the disclosure, the same strings the web renders; every refusal's words come in `message`.
- **Audit**: `app.import_statement` as today, `app.learn_statement_format` and `app.read_statement_pages`, counts and codes only, never content or a password.
- **The iPhone's side** (theirs to build): photos from VisionKit's document camera (it straightens and crops pages, so readings are better) or the library, turned upright and saved as JPEG; the confirmation and password sheets; the learn offer with its account choice and the two hold questions. `docs/ios/API.md` gains these rows when the contract is agreed.
- **MCP** reads text PDFs with saved layouts only. It never learns and never sends pages: the confirmation is the person's own, not an agent's.

## 9. Owner questions

1. **Template sharing.** Per person (built), or shared across people for the same bank layout? Recommendation: per person now; share only templates promoted into code by review.
2. **The disclosure draft.** `AI_DISCLOSURE_FORMATS_DRAFT` (its learning sentences are `LEARNING_SENT`): approve, or change it? It sends less than the earlier draft proposed: PDF text and SMS amounts are masked too, and month and day names with them. For PDFs one phrase doesn't hold literally (§2.2): "part of one sheet of it" can't describe a PDF. Recommendation: change it before approving to "part of one sheet of it (Nett reads a PDF's pages as one sheet)".
3. **Photos and scanned PDFs.** Every new photo or scan sends its real pages.
   - **At all.** Build it, with a confirmation on every upload and its own disclosure version, or not at all? Recommendation: build it; text PDFs ship first and don't wait for this answer.
   - **How a page is read** (§2.4): the model reads the picture, OCR on Nett's servers, or OCR on each device? Recommendation: the model reads the picture.
   - **The words**: the disclosure sentences and the confirmation drafted in §2.4. Approve, or change them?
   - **Nett reading pictures.** ARCHITECTURE says reading photos belongs to the person's own agent, and Nett never reads images (§1, §5.3). Yes here changes that for statements only; receipts stay as they are. Recommendation: yes, for statements only.
   - **Show the rows before importing?** The checks prove the amounts; a misread date that stays in order and inside the period could pass (§4). Recommendation: no extra step; the import says it was read from pictures, and its rows can be viewed.
   - **Keep the photos?** Stored like any statement file, as one PDF of the pages, until Start over or account deletion, with the model's reading beside it so nothing is sent twice (§7.5). Recommendation: keep them. The alternative, deleting them after the import, means an answer or a retry sends the pages again.
   - **The page limits**: 8 pages an upload and 20 pages a person a day (§6).
4. **The rate.** 10 learning calls per person per day.
5. **Locked PDFs** (§7.3). Ask for the password on each upload and keep it nowhere, refuse locked files with words, or keep the password per account? Recommendation: ask each time and keep it nowhere; remembering it on the iPhone alone is a later option.

## 10. Tests for PDFs and photos

**Built in two changes**, each with its own review: first text PDFs (the reader, the page-break checks of §4, locked PDFs once the owner answers question 5, the web and the app API); then pictures (everything behind `readsPages`, its draft disclosure and the confirmation). Text PDFs need no new disclosure, only the phrase of question 2, so they don't wait for the photo answers.

- **Synthetic only.** No real statement, name or number. PDFs are written by the tests: a small test-only writer (`packages/core/test/formats/support/pdf-writer.ts`) on the production image-PDF writer's object and cross-reference code, adding positioned text in a standard font, `TJ` runs with kerning as real producers write them, hidden text (`3 Tr`), rotated text and pages, several pages, a page made of picture tiles, and locked files (PDF's standard security handler, RC4 128-bit and AES-256, keys derived in test code with `node:crypto`; never in `src`). Every fixture is built from the synthetic statements of `formats/fixtures` (invented banks, merchants, people and numbers); the password is `000000`. Pictures are made in the tests: a small valid JPEG, with planted EXIF location, XMP and comment segments to prove they go, and PNG from code. The model is always a recorded synthetic answer; no test makes a live call.
- **Core, pure** (`packages/core/test/formats/`):
  - `pdf-table`: positioned items into rows: a blank cell keeps its column, a two-line heading merges, landscape and turned pages, a watermark and tiny text left out, furniture dropped across pages and kept above page 1's heading, page numbers on a one-page file, a label line re-setting the columns, a page with no heading carrying the widest one's columns. A property test: shuffling a page's items never changes its rows.
  - `pdf`: the scan, text, hidden-text, mixed and blank-page cases on each side of each threshold; a locked file with no, a wrong and the right password; the page and picture limits refused before any page is read; a unique word planted in the metadata, an annotation, a form field and an attached file appears nowhere in the table or the request.
  - `apply` and `validate`: a balance line and a page total skipped when they check and held when one cent off; an end marker that is a page total against the real end; the same rules on CSV and XLSX; the stricter `unverifiable` for pages.
  - `jpeg`, `page-image`, `image-pdf`: every metadata segment removed and the picture's own segments byte for byte the same; an orientation tag refused; a scan's page shrunk to the patch budget; PNG read back through `unpdf`; the same photos making the same PDF bytes; the made PDF read back as a scan.
  - `transcript`: a reading into one sheet, furniture dropped by repeats.
  - **The deterministic repeat**: a synthetic PDF learned once, then a second month of the same synthetic layout read and validated with no model port at all; and the PDF's reading equal to the reading of the same statement as CSV.
- **Server, no database** (as `learn-off.test.ts` today): `learnStatementFormat` with a PDF, and `readStatementPages` with photos and with a scan, under the real `FORMAT_LEARNING`, a recording database and recording model ports: nothing is touched but the refusal's audit, no port is called, and the request builders, passed in as dependencies that record their calls, never run. The offer and the confirmation answer nothing and read nothing. `pageReadingOn()` is false for each missing condition. A field added to `PageReadingRequest` fails the type test. The PDF password appears in no audit detail, error, log line or request: the test searches everything it captured.
- **Database** (`packages/server/test/db/formats/`; each file makes its own users with `createTestUser()` and removes them in `afterAll`, no fixed ids, no order between tests, run with two shuffle seeds): with the switch off, `submitStatement` gives the same result and the same rows as `importStatement` for a CSV, an XLSX, a text PDF, a scan and photos, and calls no port; a PDF learned end to end and its next month imported with no call; a locked PDF; a scan and photos through the confirmation (a consent for other bytes or an older version sends nothing; the same photos again send nothing; a kept reading answers a hold); the page rate refusing a whole upload that doesn't fit, calls in flight counted; every page reserved before any is sent, lost calls at their estimate; Start over and account deletion removing the file and its reading; the sweep sees one path per upload.
- **App API**: without the capability, the route answers exactly as today (its frozen fixtures); with it, each answer of §8.5, every limit and error.
- **End to end** (web, against a model double): a synthetic text PDF learned and then imported; photos through the confirmation.
