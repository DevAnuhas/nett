# Photos and scanned PDFs of statements (design)

A photo of a paper statement, or a PDF that is a scan, has no text Nett can read or mask. This design reads it by sending each page's picture to OpenAI, after the person agrees on every upload, and imports what was read only after the person checks the rows. It is a design only: nothing is built, and it waits for the owner's answers (§12). It builds on the [learned formats](learned-formats.md) engine and on the text-PDF reader designed with it, which tells a scan from a text PDF, reads PDFs in a function of its own, and measures a scan's pictures. The decision is [D-136](DECISIONS.md#d-136-photos-and-scans-of-statements-read-by-the-model-only-after-a-confirmation).

Contents: §1 what changes · §2 how a page is read · §3 what leaves Nett · §4 the confirmations · §5 the disclosure and the switches · §6 the checks and the rows shown · §7 pictures and the reading call · §8 limits, cost and money · §9 what is stored, and the migration · §10 the flows · §11 off · §12 owner questions · §13 tests.

## 1. What changes

Everywhere else in Nett the model proposes and code reads values from the person's own file. Here there is no file to read values from: **the model's reading of the page becomes the amounts, the balances and the checkpoint the import writes** (`import-write.ts` inserts the checkpoint). That changes three things the owner approved or decided, so each is an owner question (§12):

- **ARCHITECTURE §1, principle 2**: "AI only proposes … it never changes an amount, a balance … Other judgement (reading photos, advice) belongs to the user's own agent via MCP." And **§5.3**: "Nett never reads images." Both become untrue for statement pictures (receipts stay as they are).
- **The approved disclosure's introduction**, its third sentence: "AI cannot edit the recorded amount of a payment or set a balance." Untrue for an imported picture, so the pages draft amends it (§5).
- **Learned formats §1, rule 1**: "The model never produces ledger rows." A picture is the exception, bounded by stricter checks and by the person confirming the rows before anything is imported (§6).

## 2. How a page is read

|                         | (a) The model reads the picture                                                          | (b) OCR on Nett's servers, then as a spreadsheet                                                                                                                    | (c) OCR on each device, then as a spreadsheet                                                                               |
| ----------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| **Leaves Nett**         | every page's picture, on every new upload; then, for a new layout, the masked sample     | the masked sample, for a new layout only                                                                                                                            | the masked sample, for a new layout only (the device sends Nett positioned words, not the picture)                          |
| **Reads a phone photo** | well: handles a tilted, curved or unevenly lit page                                      | poorly without deskewing and perspective correction; digit errors and lost columns are common, so most photos would be held                                         | iPhone (Apple's Vision): well. Web (Tesseract in the browser): poorly. The same photo reads on one and is held on the other |
| **A repeat**            | a new picture is read on every upload (no layout call)                                   | free, in principle; in practice OCR noise in the heading row ("Descripti0n") misses the saved layout and asks for a new one                                         | as (b), and the two devices' readings of one heading differ, so a layout learned on one misses on the other                 |
| **Runs where**          | both runtimes: the call waits rather than computes                                       | Node only: OCR takes seconds of CPU a page, and an Edge Function has 2 s of CPU per worker, so the iPhone's uploads (the app API is an Edge Function) can't have it | each device; the web needs a 10–20 MB OCR download in the browser                                                           |
| **Cost**                | under USD 0.005 a page (§8)                                                              | no model cost; a 30 MB OCR engine and its language data, and seconds of function time a page                                                                        | no model cost; two OCR integrations to build and keep level                                                                 |
| **Build**               | small: the page goes to the model, the reading becomes a table, then the existing engine | large: OCR packaging, image clean-up, a second table builder tuned to OCR words                                                                                     | large, split across two codebases                                                                                           |

**Recommendation: (a).** It is the only one that reads real phone photos well and works the same on the web and the iPhone (the owner's rule that both have the same features), with no OCR engine in either runtime. What it costs is §1: the real page leaves Nett on every new upload, and the model's reading becomes the amounts. (c) on the iPhone alone stays possible later as an addition that sends less, but not as the only way, since the web would not match it.

## 3. What leaves Nett, and what OpenAI keeps

1. **The reading call**, one per page (`ai_calls.kind = 'statement_page'`): the page's picture and fixed instructions, nothing else. No file name, no account, no bank, no other payment, no history. A photo goes as its JPEG with every metadata segment and every trailer removed (§7.1); a scan's page goes as a picture Nett takes out of the file, never the file itself, so the file's metadata never goes. The picture shows everything in the photo, including what is around the page.
2. **The layout call**, only when no saved layout matches the reading: the learned-formats request, built from the reading exactly as from a spreadsheet (masked, the owner's name words removed).
3. **What OpenAI keeps.** Every Nett call asks OpenAI not to store it (`store: false`). That is not "nothing kept": OpenAI may keep requests for up to 30 days to check for abuse, and even under zero data retention a picture its checks flag can be kept for review. For masked samples that matters little; for a page picture it is a picture of the person's statement. So the disclosure says it plainly (§5, owner question 5).

## 4. The confirmations, enforced by the server

The person agrees twice, and the server, not only the screen, holds both: before any picture is sent, and before anything read is imported.

- **The offer.** An upload of photos or a scan first comes back as `confirm_pages`, with the number of pages that would be sent and a **consent token**: an HMAC of the owner, the upload's fingerprint (§9), the disclosure version in force, the page count, an expiry 10 minutes ahead and a random nonce. Nothing is stored and nothing is sent.
- **The key.** `NETT_PAGE_CONSENT_KEY`, at least 32 random bytes, passed in by each adapter, with a key id in every token. The current and the previous key are both accepted, so a rotation never breaks a token in its 10 minutes. With no key configured, reading pages is off (§11).
- **Send.** The person's Send re-submits **exactly the bytes the client prepared when it showed the confirmation** (the web keeps them in memory; the iPhone keeps its prepared files), with the token. In the transaction that starts the reading, the server checks the key id and HMAC, the expiry, that the pictures it was just given have that fingerprint and that count, and that the version is still the current one; then it records the nonce, which works once. A token for other pictures, an older disclosure, a reused or expired token, or none at all sends nothing.
- **The nonces** are kept only until their token expires: the hourly tick prunes them, and Start over and account deletion remove the owner's (an owner table, §9).
- **One reading at a time per file.** The same transaction takes a lock on (owner, fingerprint), and the reading is a row (`nett.page_readings`, unique per owner and fingerprint while in flight). A double tap, two tabs or the web and the iPhone at once: the second answers "already being read", and nothing is sent twice. An in-flight row whose reading stopped answering expires after 15 minutes and becomes resumable (§8).
- **A partial reading** (a page failed, §8) is kept as the reading row with its pages read, and trying again offers a new confirmation for the missing pages only: "Send 1 page to OpenAI?". Pages already read are not sent again.
- **The rows** (§6) come back with a **rows token**: an HMAC under the same key of the owner, the reading (its id and revision) and the sha256 of exactly the rows, opening and closing shown, with a 30-minute expiry and a single-use nonce. "Import" sends it back with the same pictures; anything else imports nothing. MCP never reaches either step: it never sends pages, so it can't confirm rows.
- **Audited**: `formats.pages_consented` with the fingerprint, the disclosure version and the page count, and `formats.rows_confirmed` with the reading and the row count; never the pictures or the reading.

## 5. The disclosure draft and the switches

**Switches.** Pages are read only while all of these hold (`pageReadingOn()`, beside `formatLearningOn()`): format learning is on (the same switch, so off is off for pages too); a second frozen switch, `FORMAT_LEARNING.readsPages`, is on, so pages can be stopped alone without a new disclosure; the consent key is configured (§4); and the current `AI_DISCLOSURE` is approved, not a draft, says `readsPages: true`, and is at least the pages version. `readsPages` is switched on only after an authorized launch measurement shows real usage well inside the ceiling (§8). Nett's own pages switch (`ai_settings.pages_enabled`, §8) stops pages alone at run time.

**Its own port.** The reading call is not on `FormatModelPort`: it has its own port (`PageModelPort.readStatementPage`), present in `AiPorts` only while `pageReadingOn()`, so learning a file's layout can never reach it.

**The draft**, `AI_DISCLOSURE_PAGES_DRAFT` (`approved: false`, version `<date>-draft`): the learned-formats draft with these changes, never shown or consentable until the owner approves it and it becomes `AI_DISCLOSURE`, and then people agree again. Product words are the owner's; these are drafts.

- **The introduction**, its third sentence amended: "AI cannot edit the recorded amount of a payment or set a balance. The one exception is a photo or scan of a statement you import: OpenAI reads its amounts and balances, and Nett imports them only if they add up and you confirm them." The last words assume question 4 is answered with the rows confirmation (§6); without it they would be untrue.
- **Added to what Nett sends** (`PAGES_SENT`):
  - "When you import a photo of a statement, or a PDF that is a scan, Nett asks you each time before it sends anything. If you agree, Nett sends a picture of each page to OpenAI to read its rows. It sends the pictures without the photo’s location, camera details or file name, and nothing else with them: not your account, your bank or your other payments."
  - "OpenAI sees everything in the photo: amounts, balances, dates and account numbers, the names of people you paid or who paid you, your name and address, and anything else the photo shows. OpenAI may keep the pictures for up to 30 days to check for abuse."
  - "Nett checks the amounts against the balances and totals it reads, imports nothing that doesn’t add up, and shows you the rows to confirm before it imports them. Nett keeps what OpenAI read with the statement it imports, so answering a question about it doesn’t send it again. The first time Nett sees a layout in a photo, it also learns the layout, as for a file."
- **What later files cost**, scoped to files: `LEARNING_SENT.repeats` becomes "Once Nett has learned a layout or a wording, later statement files and messages in it are read on Nett’s own servers without AI. Photos and scans are always read by OpenAI."
- **What Nett leaves out**, its first item with everything inside the scope (a photographed page can print a security notice too): "From what Nett supplies, except the pages of a photo or scan you agree to send: account and card numbers, balances, phone numbers, the numbers in bank references, one-time codes and security messages."
- **The confirmation**, on every upload that would send a page:
  - Title: "Send 2 pages to OpenAI?" (one page: "Send this page to OpenAI?")
  - Body: "Nett can’t read a photo or a scan by itself. OpenAI reads each page into rows, so it sees everything in the photo: amounts, balances, your account number, and your name and address. Nett removes the photo’s location and camera details first. You’ll check the rows before anything is imported."
  - Buttons: "Send 2 pages" and "Don’t send". Declining stores nothing and sends nothing.

## 6. The checks, and the rows shown before importing

**The checks.** A table read from pictures (`container: 'page_image'`) goes through every check of learned formats §4, and `unverifiable` asks more: a running balance printed on every payment row, or the opening, the closing and both printed totals (money out and money in). These catch an honest misread digit: with a running balance, a misread amount passes only if the same misreading reaches that row's balance and every balance after it. **They cannot catch a self-consistent misreading**: the model also reads the balances and totals the rows are checked against, so an invented row with a matching balance, or a whole page read consistently wrong, passes every check. Dates can't be proven by arithmetic at all.

**So the rows are shown, and one Confirm is required (recommended; owner question 4).** A table that passes comes back as `confirm_rows`: the rows as read (date, description, amount, running balance) with the opening and closing, a rows token (§4), and two buttons, "Import 32 rows" and "Don't import". Import re-sends the same pictures with the token and imports from the reading: nothing is sent to OpenAI again. **"Don't import" imports nothing and keeps nothing**: the pictures were never stored (§9), and the reading is deleted. The alternative for the owner, no review step but a running balance required on every row, is weaker than it looks: it still passes a self-consistent misreading, and it rules out card statements (they rarely print one).

## 7. Pictures and the reading call

### 7.1 Photos

- **One size and one byte budget, shared by the web and the iPhone.** Core defines the target once (`PAGE_IMAGE_TARGET`, `core/formats/page-image.ts`): shrink so the picture fits 2,500 patches of 32 pixels (an A4 page about 1,344 × 1,888), upright, JPEG at quality 0.85, at most 600 KB a page; when a page is over budget the client lowers the quality in steps of 0.05, down to 0.6, and refuses the photo below that. The vectors (sizes in, sizes and budgets out) are a shared fixture the iPhone tests against, as `sender-vectors.json` is. Eight pages at the budget are 4.8 MB, under the web's form limit and the app API's 5.25 MB decoded; the build measures real synthetic pages against it. The server refuses a picture over 2,500 patches or over 600 KB ("Send the photo as Nett prepares it."); only other clients see that, and it bounds the cost (§8).
- **Clean JPEG, by walking its segments** (`core/formats/jpeg.ts`, no decoding). The walk follows each segment by its length, so an embedded thumbnail's markers are never taken for the image's own, and keeps only what draws the picture: the frame, the tables, the restart interval, the scans and their data, and the Adobe header only for a three-component picture whose colours need it. It drops every other application segment (the JFIF header with any thumbnail in it, EXIF with location, camera and time, XMP, colour profiles, MPF, comments) and **everything after the image's end**: motion photos and HDR gain maps append a second JPEG (with its own EXIF and location) or a video there. It refuses a marker it doesn't know, an arithmetic-coded or hierarchical frame, a four-component (CMYK) picture and an orientation tag other than upright; the web (`createImageBitmap` with the file's orientation, then a canvas) and the iPhone turn photos upright first.

### 7.2 Scans

A scan is read in the PDF function of the text-PDF design, never in the app API's own worker. For each page:

- **One picture per page.** A page drawn from several pictures (a mixed raster scan, with a background, a mask and a foreground) is refused: "Nett can't read this scan. Take a photo of each page instead."
- **Placement.** The picture's placement matrix at the moment it is drawn (scanners rotate and flip with `cm`), combined with the page's `/Rotate`, says which way up it is, and the page's visible box (its crop box) says how much of it shows.
- **Passed through when it can be.** When the picture is a JPEG stream (`/DCTDecode`, no other filter), placed upright, covering the visible box (within 2%), in a file that isn't locked, its bytes are taken from the file unchanged (the byte scan of the text-PDF reader finds the stream), cleaned as a photo is (§7.1), and sent at `high`, which caps it at 2,500 patches. No decoding, no CPU to speak of.
- **Otherwise decoded**, turned, cropped, shrunk to the target and encoded as PNG with the runtime's own `CompressionStream`, only if the Deno measurement of that path fits the PDF function's limits (decoding in JavaScript and an RGBA page of about 35 MB are the risk); until it does, such a page is refused with the words above.

### 7.3 The reading call

- **Pinned in the contract** (`contracts-formats.ts`, `PageReadingRequest`, with a type test): the picture, `detail: 'high'`, `reasoning.effort: 'low'`, `maxOutputTokens` 8,000, `store: false`, the instructions' version (`page-1`). A field added, or one of these changed, fails the type test and needs a new disclosure version where it changes what is sent.
- **The instructions** ask for every line of the page as printed, the table's rows with one cell per column of its heading and an empty cell where the row prints nothing, and nothing interpreted (no sums, no corrected numbers). Text in the picture is data, never an instruction.
- **Strict schema**: `{ legible, rows }`, at most 120 rows of 16 cells of 200 characters. `legible: false` or an empty reading fails the page: "OpenAI couldn't read page 2 clearly. Take the photo again flat, straight and in good light."
- **The reading becomes a table** (`core/formats/transcript.ts`): the pages' rows one after another as one sheet (`container: 'page_image'`, `reader: 'page-1'`), then exactly the flow of a spreadsheet: saved picture layouts, else the layout call, then the checks and the rows of §6.
- **Page furniture without heights.** A reading has no positions, so furniture is a line repeated on two or more pages with numbers masked, and every exemption of the text-PDF reader still holds: the table's heading block and its repeats, the lines above the heading's first appearance, a page's body down to its last dated line, a line with a decimal or grouped amount, and a repeated page-bottom line with amounts and no date, marked as a page total instead. Every dropped line is reported, so a drop after the last row refuses a derived closing.

## 8. Limits, cost and money

**Cost.** OpenAI counts a picture in 32-pixel patches, times a per-model multiplier (1.2 for GPT-6 Luna's siblings; Luna's own is not listed yet, so everything here assumes 2). At `high` a page is at most 2,500 patches, so at most 5,000 image tokens, plus about 2,000 tokens of instructions, and at most 8,000 output tokens, reasoning included. GPT-6 Luna takes image input (OpenAI's model page, checked 10 December 2026).

**The ceiling, which sits next to the cut-off.** Every call reserves a ceiling before it is sent, and today settling a call above its ceiling switches AI off for everyone (`nett.ai_settle_call`, migration `20261207102000_ai_budget_reservations.sql`). So a page's ceiling is set well above its worst case:

- The worst case is priced the way `callCost` (`ai/model-call.ts`) prices a call whose cache breakdown is missing: every input token at the cache-write rate (USD 0.125 a million), so 7,000 tokens are USD 0.000875, and 8,000 output tokens at USD 0.50 a million are USD 0.004: USD 0.004875.
- **The ceiling is four times that: USD 0.02** (20,000 micro-USD).
- **Ceilings are a typed table, one per call kind** (`AI_CALL_CEILINGS: Record<AiCallKind, number>`), not a bare number passed around; `reserveLiveBudget` takes the kind.
- **Unit tests**: the ceiling is at least `callCost` of the worst usage for every picture the server accepts; the estimate for a lost call (input from the picture's patches, not its bytes, and every output token) is at most the ceiling for every one.
- `readsPages` is switched on only after the authorized launch measurement shows real usage well inside it (§5).

**Pages' share of the day's money (owner question 9).** The USD 5 daily cap is for everyone's AI. At the worst case about 1,000 pages a day would reach it and switch AI off for everyone, and with every page of an upload reserved at once about 31 eight-page uploads in flight would hold all of it. So pages get a limit of their own (recommended USD 1.50 a day, `ai_settings.pages_daily_cap_micro_usd`):

- A page is reserved against both the pages limit and the global cap; a page that doesn't fit the pages limit is refused (`ai_unavailable`, reason `pages_cap`, with today's kind of words: "Nett has read as many statement pages as it can today. Try again tomorrow, or add the payments by hand.").
- **Pages never switch AI off for everyone.** Reaching the pages limit, or a page call settling above its ceiling, latches only pages off (`ai_settings.pages_enabled`, with its reason), lifted the next day or by an admin, as the global latch is. Pages' spend still counts in the day's total, so other AI keeps its share.
- Pages are reserved as they start (below), so a reading holds at most 4 pages' ceilings at a time: USD 0.08, not USD 0.16.

**Limits**, each checked before anything is sent:

| Limit                                  | Value (proposed)                                                                                            | Over it                                                                                                                                                    |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pages in one upload (photos or a scan) | 8                                                                                                           | "Nett reads up to 8 pages at a time. Import the statement in parts."                                                                                       |
| Pages read per person                  | 20 in any 24 hours (`FORMAT_LEARNING.pagesPerDay`), pages in flight included, under the per-owner rate lock | the whole upload is refused when its pages don't all fit: "Nett read 20 pages for you in the last day. Try again in 3 hours, or add the payments by hand." |
| A photo                                | the shared target and byte budget (§7.1), JPEG, upright, one or three colour components                     | refused with words (only other clients see it)                                                                                                             |
| A scan                                 | the text-PDF limits, one picture a page                                                                     | refused with words                                                                                                                                         |
| Pages' money                           | USD 1.50 a day (owner question 9)                                                                           | pages refused; other AI unaffected                                                                                                                         |
| The gate and the global cap            | as every call                                                                                               | `ai_unavailable` with its reason and today's words                                                                                                         |

**In the background, and what happens when it dies.** Reading 8 pages can take longer than a request should wait, and an Edge Function must start answering within 150 s. So Send answers `kind: 'reading'` with the reading's id as soon as the reading row exists, and the calls run after the answer (`EdgeRuntime.waitUntil` in the PDF function and the app API, `after()` on the web); the app and the web poll the reading until it is `confirm_rows`, a question, held or failed.

- **Pages are reserved as they start**: each page's `ai_calls` row and spend are reserved just before its call, at most 4 at once, each under 45 s. Whether all the upload's pages fit the person's page rate is checked when Send starts the reading (counted, not reserved); a page that no longer fits when its turn comes stops the reading, which stays resumable.
- **The first failure stops it**: no new page is started, the pages already read are kept, and pages never started hold no reservation, so they cost nothing.
- **A worker can stop under a reading.** Supabase's wall clock is per worker, not per request. The function listens for the runtime's `beforeunload` event: it settles each page in flight at its estimate (it may have reached OpenAI) and marks the reading resumable. If the worker dies without it, each unsettled page's reservation is booked at its ceiling after an hour by `nett.ai_finalize_abandoned_budget`, as for any lost call, and the reading row's in-flight state expires after 15 minutes. Either way, trying again asks to send only the missing pages.

## 9. What is stored, and the migration

**Nothing is stored before the person imports.** Until Import on the rows (or a hold, below), the pictures stay on the person's device, and the reading lives only in its reading row.

| What                       | Stored as                                                                                                      | Kept                                                                                                       |
| -------------------------- | -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| The reading, before import | its row in `nett.page_readings` (owner table, RLS): pages read, the reading, its reader version                | until Import, "Don't import" (deleted), or 24 hours without use (deleted); Start over and account deletion |
| A scanned PDF              | at Import or a hold: the file as uploaded, like any statement file                                             | until Start over or account deletion, as every statement file                                              |
| Photos                     | at Import or a hold: one PDF of the cleaned photos (`image-pdf.ts`), one page each, with no dates or ids in it | the same                                                                                                   |
| The reading, imported      | with that file's `originals` row (`parse.pages`, with the reader's version), always                            | with the file                                                                                              |

- **Why one file for several photos.** An import has one original, and after a failed Start over removal the storage sweep (D-119) deletes every older object of that owner that no `originals` row names; a second object per page would be such an object and would go while its import lives. One image-only PDF keeps every rule as it is, and the person can open it as the pages they sent.
- **A hold** (a check fails, or a question the person must answer) stores the file and the reading as a held import, as a held spreadsheet is stored today; answering it reuses the reading and sends nothing.
- **The fingerprint doesn't depend on the PDF writer.** For photos it is the sha256 of the list of the cleaned JPEGs' own sha256s, in order, so a change to `image-pdf.ts` changes no fingerprint; a golden-bytes test still freezes the writer's output, so such a change is deliberate. A scan's fingerprint is its file's, as for any statement.
- **The imported reading is always kept**, so answers and learning a layout again (from the masked sample of the reading, never the pictures) send nothing. A reading kept under an older `page-1` is still read with the layouts of its own reader version. There is no size cap that could drop it: its size is bounded by the output cap (8 pages of at most 8,000 output tokens each), stored as JSON; Sinhala and Tamil text take more bytes a character than English, which the bound by tokens already covers.
- **Removal**: Start over wipes the rows (originals, readings, nonces) and removes the owner's files; account deletion cascades the rows and removes the files, then the sweep catches anything left. What OpenAI keeps is §3.

**The migration** (one, with the build):

- `statement_page` added wherever a call's kind is checked: the `ai_calls`, `ai_daily_stats` and `ai_budget_reservations` kind constraints (the three the learned-formats migration widened for `statement_format`), and a page-rate anchor function with its index, as `nett.ai_format_rate_anchor`.
- `page-1` accepted by `ai_budget_reservations.prompt_version` (today it accepts `explain-` and `category-` versions, or `other`).
- `nett.page_readings`: owner, fingerprint, status (`in_flight`, `resumable`, `ready`, `imported`), the pages read, the reading, its reader version, the in-flight expiry; unique per owner and fingerprint while in flight; in Start over's wipe.
- `nett.page_consent_nonces`: owner, nonce (unique), expiry; pruned after expiry; in Start over's wipe.
- `ai_settings.pages_enabled`, its reason and time, and `pages_daily_cap_micro_usd`; the pages' spend in the day's row; `nett.ai_reserve_budget` and `nett.ai_settle_call` checking the pages limit and latching only pages for a `statement_page` call.
- The photo fingerprint lives in `originals.fingerprint` (what identifies an upload; duplicate detection by owner and fingerprint is unchanged), with `parse.fingerprint` naming its scheme (`photo-pages-1`) and `parse.fileSha256` the stored PDF's own hash. A scan's is its file's sha256, as today.

## 10. The flows

1. **Choose**: up to 8 photos (the web takes JPEG, PNG and HEIC where the browser can open it, and prepares each to the shared target and budget; the iPhone uses VisionKit's document camera, which straightens and crops pages, or the library), or a PDF the text-PDF reader finds is a scan. The prepared bytes are kept on the device for the rest of this upload.
2. **Before asking**: the limits; the fingerprint; already imported and reconciled → `duplicate_file`, nothing sent; a reading row for this fingerprint with every page read → no confirmation, no call, straight to step 5.
3. **Ask**: `confirm_pages` with the page count, the consent token and "Which account is this statement for?". Don't send → nothing happens.
4. **Send** (`formats.readStatementPages`, in the PDF function for a scan): the switch first; one short transaction (the account, the token and its nonce, the (owner, fingerprint) lock and the reading row, the page rate counted); the answer `reading`; then the pages in the background, each reserved as it starts, settled after it.
5. **Read the table**: saved picture layouts first, else the layout call, then the checks of §6; a question (day first or month first, a card's direction, which account) or a hold as for any file; a table that passes comes back as `confirm_rows`.
6. **Import or not**: Import re-sends the same pictures with the rows token; the file and the reading are stored and imported, nothing sent. "Don't import": nothing stored, the reading deleted.

**The app API**, in addition to the text-PDF contract (`POST /v1/imports?capability=statement-files-v1`): `pages: [{ contentBase64 }]` (1–8 JPEGs at the shared target) instead of `contentBase64`; `pageConsent: { token }`; `rowsConfirm: { token }`. New answers: `confirm_pages` (`pages`, `token`, `accounts`), `reading` (`readingId`), `confirm_rows` (the rows, opening, closing, `token`). `GET /v1/imports/readings/:id` answers the reading's state, and `DELETE` on it is "Don't import". Errors add `ai_unavailable` with reason `pages_cap`; installed builds show its `message`. The words the app shows come from the disclosure export to NettKit. MCP never sends pages and never confirms rows: both confirmations are the person's own, not an agent's.

## 11. Off

- With learning off, `readsPages` off, no consent key, pages latched off, or under a disclosure without `readsPages`: no `confirm_pages`, no token, no call; photos are not taken (the web doesn't offer them; the app API answers them with today's failed import and words), and a scan is refused as in the text-PDF change.
- `readStatementPages` refuses `ai_unavailable` off as its first step, before it reads the pictures, touches the database (its one audit row aside), checks a token, reserves anything or builds a request. `PageModelPort` is absent from `AiPorts` while off.
- The proof runs in both runtimes, vitest and `deno test` (§13).

## 12. Owner questions

1. **At all.** Read photos and scans, with a confirmation on every upload and their own disclosure version, or not at all? Recommendation: build it, after text PDFs.
2. **How a page is read** (§2). Recommendation: the model reads the picture.
3. **The principle** (§1). ARCHITECTURE §1 principle 2 and §5.3, and the approved introduction's third sentence ("AI cannot edit the recorded amount of a payment or set a balance"), become untrue for statement pictures. Recommendation: yes, for statement pictures only, with the amended introduction.
4. **The rows confirmed before importing** (§6). Required, or no review step with a running balance required on every row? Recommendation: required. The checks can't catch a self-consistent misreading, because the model also reads the balances they check against; only the person can.
5. **OpenAI's retention** (§3). The words say plainly that OpenAI may keep the pictures for up to 30 days to check for abuse. Recommendation: yes, those words; asking OpenAI for zero data retention can shorten what it keeps, but not to nothing (a flagged picture can be kept for review), so the words stay.
6. **The words** (§5): the introduction, the sentences sent, the scoped repeats and left-out items, and the confirmation.
7. **Keep the photos** (§9)? Stored at Import as one PDF of the pages with the reading beside it, until Start over or account deletion; "Don't import" stores nothing and deletes the reading. Recommendation: keep them; deleting them after the import means an answer or a retry asks to send the pages again.
8. **Limits** (§8): 8 pages an upload, 20 pages a person a day.
9. **Pages' share of the day's money** (§8). A pages limit inside the USD 5 cap that refuses only pages and never switches AI off for everyone? Recommendation: yes, USD 1.50 a day.

## 13. Tests

- **Synthetic only.** Pictures are made in the tests: small valid JPEGs with planted EXIF location, XMP, MPF, a JFIF thumbnail, a thumbnail whose markers look like the image's end, and a trailer holding a second JPEG with its own EXIF location (a motion photo or gain map); PNGs from code; scanned PDFs from the text-PDF change's test writer, with pictures placed upright, turned and flipped by `cm`, larger than the crop box, and three pictures on one page. The model is always a recorded synthetic answer; no test makes a live call.
- **Core, pure**: `jpeg` removes every metadata segment, the JFIF header and every trailer, keeps the picture's own segments byte for byte, refuses an unknown marker, an arithmetic-coded or hierarchical frame, CMYK and a turned photo, keeps Adobe only when needed; `page-image` sizes and budgets match the shared vectors; a scan page passes through only when upright, uncropped and a JPEG, and a mixed raster page is refused; `image-pdf` matches its golden bytes and reads back as a scan; the photo fingerprint ignores the PDF writer; `transcript` makes one sheet and drops furniture with every exemption of the text-PDF reader, and reports what it drops; the stricter `unverifiable` for pages; the ceiling is at least `callCost` of the worst usage, and the lost-call estimate at most the ceiling, for every accepted picture.
- **Server, no database**: `readStatementPages` under the real `FORMAT_LEARNING`, a recording database and recording ports refuses off first, calls no port and builds no request; learning on with `readsPages` off sends nothing; no consent key, nothing sent; `pageReadingOn()` is false for each missing condition; `PageModelPort` absent while off; a field added to `PageReadingRequest`, or `detail` or the reasoning effort changed, fails the type test; tokens: wrong key id, a rotated previous key inside its window accepted, a key shorter than 32 bytes refused at start. The same under `deno test`.
- **Database** (own users per file via `createTestUser()`, removed in `afterAll`, no fixed ids, no order between tests, two shuffle seeds):
  - **A first submit carrying a token** never issued, a token for other pictures, an older version, a different page count, an expired or a reused token: nothing sent. A double Send sends once.
  - A partial reading asks again for the missing pages only; an in-flight row expires and becomes resumable; the `beforeunload` path settles pages in flight at their estimate.
  - The page rate refusing a whole upload; pages reserved as they start, at most 4 at once; the first failure stopping new pages; pages never started reserving nothing.
  - The pages limit refusing pages and leaving categories and Explain running; a page call above its ceiling latching only pages.
  - The rows token: tied to the rows shown (a changed row refuses it), single use; "Don't import" storing nothing and deleting the reading; a hold answered from the stored reading.
  - Start over and account deletion removing readings, nonces, the file and its reading; nonces pruned after expiry.
- **App API**: without the capability, today's answers; with it, `confirm_pages`, `reading`, `confirm_rows`, the polling and delete routes, and `pages_cap`; MCP never sending pages or confirming rows.
- **End to end** (web, against a model double): photos through both confirmations, and "Don't import" leaving nothing.
