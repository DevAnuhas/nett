# Nett architecture (the contract)

This document pins the shared contracts every part of Nett builds against. Code that disagrees with it is a bug in one or the other: fix the code, or change this file **and** the code in the same commit with a `docs/DECISIONS.md` entry.

Pinned artefacts referenced below:

| Contract                                                       | File                                                                  |
| -------------------------------------------------------------- | --------------------------------------------------------------------- |
| Database schema, RLS, invariants                               | `supabase/migrations/20261202000001_init.sql`                         |
| Domain types, enums, parser interface, question/rule shapes    | `packages/core/src/types.ts`                                          |
| Money arithmetic                                               | `packages/core/src/money.ts`                                          |
| Parser registry                                                | `packages/core/src/parsers/index.ts`                                  |
| Server API (read models, inputs)                               | `packages/server/src/contracts.ts`                                    |
| Server use-case signatures                                     | `packages/server/src/*.ts` stubs                                      |
| Request context, RLS-scoped transactions, audit                | `packages/server/src/db.ts`                                           |
| MCP tool names, scopes, input schemas                          | `packages/mcp/src/schemas.ts`                                         |
| AI questions and memory: design, routes, schema plan           | `docs/ai.md`                                                          |
| AI contract: proposals, memory, model payloads                 | `packages/server/src/contracts-ai*.ts`                                |
| AI disclosure copy (one source)                                | `packages/core/src/ai-disclosure.ts`                                  |
| Learned formats: design, what is sent, templates               | `docs/learned-formats.md`, `packages/server/src/contracts-formats.ts` |
| Hosts, apps, cookies, passkeys, iPhone identifiers, DNS        | `docs/domains.md`                                                     |
| Subscription: entitlements, access rule, RevenueCat webhook    | `docs/billing.md`                                                     |
| MCP on `mcp.nettsavings.com` (`apps/mcp`), parity, deploys     | `docs/mcp-server.md`                                                  |
| Onboarding: the picture, the estimate, the save, the checklist | `docs/onboarding.md`                                                  |
| Sign in with Apple and Google, revocation at deletion          | `docs/sign-in-providers.md`                                           |

---

## 1. Principles

1. **Exact to the cent.** Amounts are integer minor units (`bigint` in Postgres, safe integers in TS) plus an ISO currency. No floats anywhere near money. FX uses integer parts-per-million rates and banker's rounding (`money.ts`).
2. **Deterministic core; AI only proposes.** Parsing, matching, reconciliation, balances, rules and planning maths are pure, tested TypeScript. Nett's AI (OpenAI, `docs/ai.md`, D-117, built from phase B) only proposes a category or reads the person's own words into drafts: code validates every proposal, it never changes an amount, a balance, a link or reconciliation, and what the person explains waits for their Confirm. Other judgement (reading photos, advice) belongs to the user's own agent via MCP.
3. **Double entry.** Every transaction is ≥ 2 ledger lines that sum to zero per currency. A balance is the sum of a place's lines. Both are enforced by the database.
4. **The bank statement is the truth.** SMS, manual and bank feed entries remain unverified estimates until a statement row clears them. An import that does not reconcile to the cent is _held_, never partially applied.
5. **Isolation by the database.** Every row has `owner_id`; RLS restricts rows to `auth.uid()`. Server code never bypasses it (§7.1).
6. **Ask, then remember.** When unsure, create a question with a best guess and 2–4 one-tap options; answers become rules so the same question never returns.
7. **Runtime-agnostic packages.** `packages/*` run in Node (Next.js on Vercel) and Deno (Supabase Edge Functions). No `node:*` imports in `src/`, relative imports carry `.ts`, env access only in adapters.

## 2. Repository layout and ownership

```
apps/web/                     Next.js 16 App Router PWA (UI, server actions, route handlers), app.nettsavings.com
apps/site/                    Next.js website on nettsavings.com (marketing, blog, MCP docs, legal); no sign-in, no data
apps/mcp/                     MCP on mcp.nettsavings.com: xmcp, one thin file per tool over packages/mcp (docs/mcp-server.md)
packages/core/                Pure domain logic. No IO.
  src/types.ts  money.ts      [orchestrator]  pinned contracts
  src/parsers/**              [parsers]       bank plug-ins + fixtures + merchant normaliser
  src/ledger/** reconcile/** rules/** questions/**  [engine]
  src/planning/**             [planning]
  src/formats/**              [import]        learned statement templates: sample, resolve, apply, validate (D-131)
packages/server/              Use-cases over Postgres (postgres.js). Node + Deno.
  src/db.ts errors.ts contracts.ts   [orchestrator]
  src/ingest.ts imports.ts review.ts entries.ts transactions.ts   [engine]
  src/accounts.ts planning.ts goals.ts                            [planning]
  src/access.ts notify.ts system.ts account-deletion.ts          [platform]
  src/billing.ts billing/** contracts-billing.ts jobs/**          billing (docs/billing.md), the hourly jobs' runner (D-180)
  src/news/** contracts-news.ts                                   news (docs/email.md): consent, the news function, its jobs; src/news/system.ts is its system path
packages/mcp/                 MCP tool definitions + handlers (runtime-agnostic)   [platform]
supabase/migrations/          SQL. 0001 is [orchestrator]; later migrations: whoever needs them, numbered by timestamp, one concern each.
supabase/functions/ingest     SMS ingest endpoint (Deno)   [platform]
supabase/functions/mcp        Remote MCP server (Deno)     [platform], retired once apps/mcp is live (D-156)
supabase/functions/billing    RevenueCat webhook (Deno)    docs/billing.md
supabase/functions/news       News consent, sending, Resend webhook (Deno)   docs/email.md
supabase/functions/jobs       The hourly jobs that need vendor keys (Deno)   D-180
apps/web/src/app/api/**       cron + push route handlers   [platform]
apps/web/** (rest)            UI                           [ui]
scripts/seed-demo.ts          demo workspace               [platform]
e2e/                          Playwright journeys          [orchestrator]
```

Builders only edit files they own. Need a change in someone else's file? Ask the orchestrator (contract change) or leave a `TODO(owner):` note and work against the pinned signature.

## 3. Data model

All tables live in schema `nett`, which is **not** exposed through the Supabase Data API. See the migration for columns; this section states semantics.

### 3.1 Places (`nett.accounts`)

A _place_ is anywhere money sits or goes. `kind`:

| kind          | meaning                                       | sign of balance               |
| ------------- | --------------------------------------------- | ----------------------------- |
| `bank`        | statement-backed bank account                 | + money you have              |
| `credit_card` | statement-backed card                         | − you owe the bank            |
| `cash`        | cash wallet                                   | +                             |
| `wallet`      | payment wallet / pass-through (PayPal)        | + (usually 0)                 |
| `investment`  | money moved into an MMF/FD/asset (cost basis) | +                             |
| `person`      | who owes whom                                 | + they owe me, − I owe them   |
| `income`      | income source                                 | − total earned                |
| `expense`     | spending category                             | + total spent                 |
| `equity`      | opening balances, asset sales                 | −                             |
| `clearing`    | in transit, unassigned, unidentified, FX      | 0 when everything is resolved |

Lines on `bank/credit_card/cash/wallet/investment` must be in the place's currency (trigger). Other places can carry several currencies; balances are reported per currency.

**Institutions (`bank_code`).** A bank account or credit card names its bank, and a wallet its provider, with a code from `packages/core/src/institutions.ts`, the one catalog both apps read (D-050, D-130). That file is pure data plus helpers:

- `Institution` has a code, a full name, a short code (searched, not shown), a kind (`bank` / `card` / `wallet`), search aliases, and a logo file in `apps/web/public/institutions/` (null shows a monogram).
- `INSTITUTIONS` lists every CBSL-licensed bank that takes public deposits, Dialog Pay, FriMi and PayPal, then the card networks (catalog-only: no place picks them yet, D-130). The first 32 rows are the ones installed iPhone builds know: new rows only ever go after them.
- `institutionByCode` looks a code up; `institutionKindsFor(place)` / `institutionsFor(place)` / `institutionFitsPlace(place, code)` say which institutions a kind of place can belong to: banks for `bank` and `credit_card`, wallets for `wallet`, nothing else (D-130).
- `institutionSupport(code)` is derived from the parser registry. Deprecated (D-130): neither app shows it; `GET /v1/institutions` still sends it, unchanged, for installed builds.

Every mark sits on one tile, the same in both apps and both themes: `packages/core/src/institution-tile.ts` (`INSTITUTION_TILE`, `monogram`, `tileMark`), free of the parser registry so the browser can load it.

`createAccount` / `updateAccount` take only a listed code the place can belong to (`assertInstitution`, on core's `institutionFitsPlace`): a bank on `bank` / `credit_card`, a wallet on `wallet`. A card network is refused on every place, because routing keys on the bank code. Anything else is `invalid_input`. The database keeps `bank_code` off every other kind (`accounts_bank_code_only_for_statement_accounts`). Engine code only ever matches `bank_code` against parser codes, so a manual bank's place is never routed an SMS or a statement.

### 3.2 System places (created for every user by `nett.bootstrap_owner`)

| `system_role`        | kind     | used for                                                                                       |
| -------------------- | -------- | ---------------------------------------------------------------------------------------------- |
| `cash_wallet`        | cash     | ATM withdrawals, manual cash spends, cash counts                                               |
| `opening_balances`   | equity   | opening balance of a place (first statement, or a user's starting balance)                     |
| `asset_sales`        | equity   | one-off asset sales (never income)                                                             |
| `in_transit`         | clearing | own-account transfer whose other side has not arrived yet                                      |
| `unassigned_payment` | clearing | manual/receipt entries whose paying account is unknown; joined later by the SMS/statement line |
| `unidentified`       | clearing | money in/out we cannot classify yet (a question is open)                                       |
| `fx_clearing`        | clearing | cross-currency transactions (one line per currency, each currency balances)                    |
| `uncategorised`      | expense  | spending whose category is unknown (a question is open)                                        |
| `bank_fees`          | expense  | every fee: separate fee rows and folded fees                                                   |
| `tax`                | expense  | withholding tax; tax credits post negative here                                                |
| `cash_untracked`     | expense  | gap found by a cash count                                                                      |
| `interest`           | income   | interest earned                                                                                |
| `other_income`       | income   | income with no better source                                                                   |

Plus 15 default spending categories (Groceries, Eating out, …). Users add categories, people, income sources and money places.

### 3.3 Sign convention

Line `amount_minor` is **+ into the place (debit), − out of the place (credit)**.

| Event                                  | Lines                                                                                                                                                            |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Card purchase Rs 850                   | bank −85000, Eating out +85000                                                                                                                                   |
| Own transfer 50,000 + 25 fee           | ComBank −5000000, Sampath +5000000 (one txn, kind transfer); fee is its own txn if it is its own statement row: ComBank −2500, Bank fees +2500 (linked `fee_of`) |
| ATM 5,030 incl. fee (Sampath)          | Sampath −503000, Cash +500000, Bank fees +3000                                                                                                                   |
| Shared bill 4,000, me + 3 people equal | bank −400000, Phone & internet +100000, Ama +100000, Kamal +100000, Nimal +100000                                                                                |
| Kamal repays 1,000                     | bank +100000, Kamal −100000 (kind settlement)                                                                                                                    |
| Refund 300 of a PayPal purchase        | bank +30000, (original category) −30000, linked `refund_of`                                                                                                      |
| USD 3.50 card purchase (estimate)      | bank −121100, Subscriptions +121100, `original` = USD 350, `fx_rate_ppm` = 346000000                                                                             |
| Salary 250,000                         | bank +25000000, Salary −25000000                                                                                                                                 |
| Asset sale 300,000 (car)               | bank +30000000, Asset sales −30000000 (kind asset_sale; never income)                                                                                            |
| Opening balance 12,000                 | bank +1200000, Opening balances −1200000                                                                                                                         |

### 3.4 Transaction state and line clear state

`transactions.state`:

- `estimated`: amount from an SMS, manual entry or receipt; not yet seen on a statement.
- `confirmed`: every statement-backed line of the transaction is cleared by a statement row (or the transaction has no statement-backed line and the user confirmed it, e.g. a cash spend they typed).
- `needs_review`: something does not add up: `review_reason` says what (`types.ts REVIEW_REASONS`). A question is open.
- `void`: never happened (cancelled authorisation, never-posted estimate the user dismissed, duplicate). Lines are kept for history and excluded from balances. Statement-backed transactions can never be voided (trigger).

`ledger_lines.clear_state` (only on `bank`/`credit_card` lines):

- `pending`: not seen on a statement yet.
- `cleared`: matched to `statement_row_id`; `cleared_on` = statement transaction date. Immutable (trigger).
- `opening`: folded into the opening balance of the account's first imported statement; `cleared_on` = period start − 1 day.

Balances:

- **current balance** = Σ non-void lines (view `nett.account_balances.balance_minor`).
- **cleared total** = Σ non-void lines with clear_state `cleared` or `opening` (`cleared_minor`). After every successful import it equals the statement closing balance exactly.
- **verified** = latest checkpoint (`nett.latest_checkpoints`): "Verified to the cent up to `as_of`". Anything after it, or still pending, is "estimated since <earliest pending purchase date after the checkpoint>".
- **balance known** (`AccountVerification.balanceKnown`, bank accounts and cards) = a checkpoint, an `opening` line or a non-void `opening_balance` transaction anchors the place. Without one, the balance is only SMS movement since tracking began: shown as movement, left out of Safe to spend and of Home's group totals.
- **freshness** (`AccountSummary`): `lastCountedOn` = the owner-time-zone date of a cash place's latest count; `valueAsOf` = how old an investment place's value is (per open holding, the latest MMF price `as_of` or a manual asset's `valued_on`; the oldest when there are several; fixed deposits have none, their value follows from their terms). The UI marks any of these, and "Verified to", stale when more than 7 days before today.

### 3.5 Invariants enforced by the database

- Lines of a transaction sum to 0 per currency; ≥ 2 lines (deferred constraint trigger, checked at commit).
- Composite `(owner_id, id)` foreign keys everywhere: a row can only reference the same owner's rows (FK checks bypass RLS, so a plain FK would leak).
- Statement-backed lines: amount, place, currency, row, date and clear state are immutable; never deleted. Statement-backed transactions cannot be voided or deleted.
- `originals` are append-only except `status`/`parse`; never deleted. `checkpoints`, `statement_rows`, `statement_imports`, `audit_log` are insert-only for app code.
- These guards bind the `authenticated` role (all app code). Admin maintenance as `postgres` and account-deletion cascades pass.

## 4. Bank parser plug-ins

Interface: `BankParser` in `types.ts`. Registry: `parsers/index.ts`. Each bank lives in `packages/core/src/parsers/banks/<code>/` with `index.ts` (the plug-in), `sms.ts`, `statement.ts`, `classify.ts`, `fixtures/` (synthetic only) and tests in `packages/core/test/parsers/<code>/`.

Rules:

- Parsers are pure and total: never throw on unknown input; return `{ type: 'unrecognised' }` / `{ ok: false, error }`.
- OTPs are detected **before** bank parsing (`isOtp`) and never stored anywhere, including logs and test snapshots of server responses.
- Times: SMS local times are interpreted in the owner's time zone (`SmsInput.timeZone`, default `Asia/Colombo`) and emitted as ISO 8601 with offset. SMS without a date (ComBank credit) use the receive date.
- `normalizeMerchant` is shared by all banks: upper-case, collapse spaces, drop trailing country code (2 letters), city tokens glued or not (`STRCOLOMBO 01 LK` → `STR`, `NUGEGODA COLK` → drop), terminal ids (8 digits), card-scheme refs (`* AB12CD`, `+100****0000`), `PAYPAL *X` → `X` with wallet noted by the classifier. It must be idempotent: `n(n(x)) = n(x)`.
- Statement parsers return rows in file order with signed amounts, and derive opening (first balance − first amount) / closing (last balance) when the file lacks them (`openingDerived`/`closingDerived`).
- Adding a bank = a new folder + one line in `PARSERS` + fixtures + tests. Nothing else in Nett changes: its code must already be in `INSTITUTIONS` (a test checks every parser has one). The pickers show no badge (D-130); the deprecated `support` field of `GET /v1/institutions` turns from `manual` to `sms_and_statements` on its own.

## 5. Flows

### 5.1 SMS capture (`ingest.ingestSms`)

0. **On the phone** (the prebuilt "nett" Shortcut, `docs/shortcut.md`, D-047): its first line is iOS 27's Message trigger, "Message contains" a single space, so practically every text runs it and becomes its input (on iOS 26 a Message automation runs it instead). Replace Text removes invisible characters and the banks' do-not-share footers; a text that mentions a one-time code stops there (the server's `isOtp`, step for step, from the shared sources in `packages/core/src/parsers/otp.ts`), and so does any text the bank alert pattern does not match. The alert pattern is the union of the content signatures every bank plug-in declares per alert type, each spanning its whole template. The shortcut only sends texts that look like a bank alert; the steps below keep only real ones.
1. Edge function authenticates the device token first (§8.2; unknown → 401) and enforces limits (atomic per-device per-minute counter in `nett.ingest_rate`). The Shortcut's **test alert** (marker `NETT-TEST`) is answered `202 test` here: the token lookup has marked the device as heard from, `ingest.test` is audited, nothing is stored. Then OTPs (`isOtp`) are dropped before anything else touches the DB: the drop is audited against the device, never with the text.
   An SMS about a day before the first day Nett counts (`profiles.track_from`; the alert's own time, else when it arrived, in the owner's zone) is dropped here too, unstored, with outcome `before_start` (D-057).
2. Fingerprint = sha256(`sender` ‖ `text` ‖ `receivedAt` truncated to the second ‖ the delivery id, when the phone sent one), with the sender step 3 decides. Insert into `originals` (`kind sms`, `via shortcut`, `delivery_id`). Conflict on `(owner_id, fingerprint)` → `duplicate`, nothing else happens. Before the insert, under the (sender, text) lock, a message the owner already has is a `duplicate` too (D-133):
   - **with a delivery id** (the iPhone app: one random UUID per message, the same one when it retries that message): the same id with the same sender and text received within ±31 days, or the same text within ±15 minutes stored without an id (the Shortcut and the app capturing one alert). Identical texts with different ids are separate messages: two identical purchases in one minute, two "cancelled" alerts. The same id with another text is stored too, its audit row flagged `deliveryIdReused`;
   - **without one** (the Shortcut, older app builds): the same text within ±15 minutes, with or without an id, as before ids.
3. Which bank (D-030 as amended by D-048), before step 2's insert:
   - the sender is the sender id of a bank the user has a place for → that bank;
   - the sender is another bank's id → dropped;
   - the sender is a number (digits and phone punctuation only: a stranger, a short code) → dropped;
   - no sender, or a contact's name (as some Message automations pass) → the one bank the user has whose parser reads the text as an alert, stored under that bank's sender id (so the same alert with and without a sender is one message). None, or more than one → dropped.
   - the sender is one the user **bound** to one of their accounts (`nett.sms_senders`, D-132), checked first: read as that account's bank reads (its plug-in when it has one, then the user's learned wordings), filed on the account its digits name or, when it names none, the bound account. A name or a number (in `normalizeSender`'s form) can be bound, as the user's own word; another plug-in bank's id cannot. A one-time code is dropped first whoever sent it, before any lookup or delivery-id check (`isCodeForEverySender`); a bound sender's security messages are dropped unstored too (outcome `security`, counted per phone on Capture health).

   A dropped text is **not stored at all** (`sender_not_allowed`, audited without the body): personal messages never reach the database, even if a misconfigured Shortcut forwards them.

4. Parse with the plug-in; a text it does not read is read by the user's learned wordings for that sender (`nett.learned_formats` kind `sms`, [learned formats](learned-formats.md) §3.3), deterministically; still not read → stored `ignored` as before. Route `AccountRef` → place via `account_aliases` (`card_last4`, `account_suffix`, `account_number`). Unknown ref → `unrouted` + `route_account` question.
5. By type:
   - `card_purchase`: estimated purchase on the place. Foreign currency → convert with the latest `fx_rates` (statement-learned, else a default per bank of 346 LKR/USD) and keep `original_*` + `fx_rate_ppm`. Classify (§6.3): rule → shared-bill template → merchant history → `uncategorised` + `categorize` question.
     **Join before create:** if a pending manual/receipt transaction on `unassigned_payment` or on this place has the same amount (or within FX tolerance) and date within [P−1, P+2] and compatible merchant, the SMS joins it (evidence added, unassigned line moved to this place) instead of creating a new one.
   - `atm_withdrawal`: place → cash wallet. If `feeFolded`, split by fee pattern (§5.2 d) into cash + bank fees.
   - `account_credit`: estimated money in. Classify: pending own-transfer pair (§5.2 e) → income profile (amount/payer) → otherwise `unidentified` + `transfer_or_spend` question. A person who owes exactly this amount is offered as the **best-guess option** of that question, never settled automatically: an SMS credit names no payer, and a wrong guess would silently corrupt two people's balances (D-025).
   - `transfer_out`: estimated money out to `unidentified` + question, unless it pairs with a pending credit on another own place within 3 days (then one transfer).
   - `declined`: `sms_events` row. If within 15 minutes the same merchant + amount succeeds on another place, link it (`linked_transaction_id`).
   - `cancelled`: void the most recent open (estimated, pending, not voided) purchase on that card whose merchant starts with `merchantPrefix`, within 7 days. None or more than one → `cancel_ambiguous` question with the candidates.
6. Planning hook `planning.onTransactionsPosted` runs in the same DB transaction.
7. Urgent questions (amount ≥ threshold, or anything that does not add up) enqueue an instant notification.

Budget: an SMS becomes an estimated transaction within one request (< 1 s server time), so "within a minute" is met by construction.

### 5.2 Statement import and reconciliation (`imports.importStatement`)

The pure planner (`core/reconcile`) computes everything; the use-case loads inputs, calls it, writes the plan in **one** DB transaction, then re-checks the balance in SQL before commit.

0. **Store the original.** sha256 of the bytes = file fingerprint. Same bytes imported before → `duplicate_file` (return the previous result). Upload to Storage `originals/<owner_id>/statements/<yyyy>/<uuid>.<ext>`.
1. **Detect + parse** with the plug-in (`detectStatementParser`), else with one of the person's learned templates (`nett.learned_formats`, [learned formats](learned-formats.md), D-131): deterministic, no model, and every check of its §4 first. A template that matches but fails a check → held `format_check_failed` with the rule, the row and the difference. Nothing reads it → `failed` (`unsupported`). Learning a new layout is a separate use-case (`formats.learnStatementFormat`), off until its disclosure is approved.
2. **Route** `ParsedStatement.account` → place via aliases (or `input.accountId`). Unknown → held `unknown_account` (the UI offers "Add this account" then re-run).
3. **(a) Self-consistency.** `running = opening`; for each row `running += amount`; when the row prints a balance it must equal `running`; finally `running` must equal `closing`. First failure → held `self_check_failed` with the row, expected, printed and difference.
   **Track from (D-057).** A self-consistent file is then cut at `profiles.track_from` (core `statementFrom`): the leading rows dated before it are left out (`summary.beforeStart`), the statement opens on that day with its own running balance at the end of the day before (the printed balance of the last earlier row, else the opening plus the earlier rows), and its rows are renumbered from 0. Every later step sees only the cut statement, so the opening line lands on the day before the start and the rest reconciles to the cent. A statement that ends before the start is held `before_track_from` with nothing imported.
4. **Overlap.** Row fingerprint = sha256(`accountId` ‖ `txnDate` ‖ `amount` ‖ `balance ?? ''` ‖ normalised description ‖ occurrence index of this exact tuple within the file). Rows already in `statement_rows` for the place are _skipped duplicates_. Duplicates must form a prefix of the file (overlapping exports). A duplicate after a new row → held `self_check_failed` ("overlap is not contiguous"). All rows duplicates → `reconciled` with nothing new.
5. **Chronology.** If the place has a checkpoint with `as_of` ≥ the last _new_ row date, the file is older than verified history → held `older_than_verified`.
6. **(g, first half) Opening continuity.** `effectiveOpening` = printed balance of the last skipped duplicate, else `opening`. `clearedTotal` = Σ cleared + opening lines on the place.
   - Place never reconciled (no cleared/opening lines): **first import**. Pending estimates on the place dated before `periodStart` that do not match a row in step 7 become `opening` lines; an opening-balance transaction (place vs `opening_balances`, `confirmed`, clear_state `opening`, `cleared_on` = periodStart − 1) is created for `effectiveOpening − Σ(those folded estimates)`. Any estimated starting balance the user typed for the place is voided.
   - Otherwise `clearedTotal` must equal `effectiveOpening`, else held `opening_mismatch` with both amounts, the latest checkpoint date and the difference (the classic cause: a missing statement in between).
7. **(b) Match estimates.** For each new row (file order) find pending lines on the place (and on `unassigned_payment`) with the same signed amount whose purchase date P satisfies `txnDate ∈ [P−1, P+6]` (or `valueDate` in that window). Score: closer date, then merchant similarity, then older first; one-to-one, greedy by best score. FX estimates (`original_currency ≠ place currency`) match within ±5 % with merchant similarity ≥ 0.6; the line amount is replaced by the statement amount (the other side follows), a new `fx_rates` row is learned. Matched → line `cleared` (row id, `cleared_on` = txnDate), transaction `confirmed` when all its statement-backed lines are cleared, `posted_date` = txnDate, evidence `statement_row`.
8. **(c) Create the rest** as `confirmed` transactions, classified by `classifyRow` + rules (§6.3):
   - `fee` → Bank fees (kind fee); if it names a payee and an outgoing transfer to that payee is within 3 days, link `fee_of`.
   - `interest` → Interest income. `tax` → Tax (credit = negative tax).
   - `atm_withdrawal` → Cash (fee split per (d)). `cash_deposit` → from Cash.
   - `reversal` → refund linked `refund_of` to the original (same place, merchant match, amount ≤ original, within 60 days), posted against the original's category; no original → `uncategorised` + question.
   - `wallet` → pass-through: place → Wallet → category (four lines; the wallet nets to 0).
   - `transfer` → step (e).
   - `card_purchase` / `unknown` → rule / template / merchant history / `uncategorised` + `categorize` question.
9. **(d) Folded fees.** For `atm_folded` plug-in patterns: `remainder = |amount| mod dispenseUnit`. Remainder in the bank's known list or a learned `split_fee` pattern → cash + fee lines. Learned `no_fee` → all cash. Unknown remainder → all cash now + `fee_pattern` question (asked once per bank + remainder; the answer is stored in `fee_patterns` and re-applied to every matching transaction).
10. **(e) Own transfers.** A new row whose counterpart can be found among pending lines on `in_transit`/`unidentified` from _another own place_ (opposite sign, same amount, dates within ±3 days) is **paired**: the clearing line is replaced by this place's line cleared by this row; any open question on it is `auto_resolved`. Unpaired transfer-like debits that name another own place (alias/number) go to `in_transit` (high confidence); bare names/references go to `unidentified` + `transfer_or_spend` question. Unpaired credits likewise (person aliases settle a person's balance first, §5.5).
11. **(f) Never posted.** Pending estimates on the place with purchase date in [periodStart − 1, periodEnd − 7] that matched nothing → `needs_review` (`never_posted`) + question (options: it was cancelled → void; it's still pending → keep; it's this other row → re-match).
12. **(g, second half) Closing check.** Inside the DB transaction, after all writes: `SELECT cleared_minor FROM nett.account_balances` for the place must equal `closing`. Otherwise roll back, store the import as held `closing_mismatch` with the difference and the suspect rows (this indicates a bug; it must never happen in tests).
13. **Checkpoint.** Insert `checkpoints(as_of = periodEnd, balance = closing)`. The place now shows "Verified to the cent up to <periodEnd>".

The `ImportResult` (contracts) is what the UI's result screen and MCP return: "Reconciled to the cent", or "Held: <difference> doesn't add up, here's why".

### 5.3 Manual entry and bill photos (`entries.addTransaction`, `entries.attachReceipt`)

Fast add: amount + description (+ optional place/category/person/split/project/date). Default place for money out is the cash wallet; money in names its place. The date is today or earlier in the owner's time zone (D-071), for settlements too. Entries are `estimated` (source `manual`/`agent`). Cash entries have no statement and are effectively final; bank entries wait for their statement row like an SMS estimate.

**Undo of an entry just made** (`entries.undoEntry`, D-070): Add, Count cash and Settle up offer Undo for a few seconds. It voids the entry with its flow's reason ("added by mistake", "Cash count undone", "Settlement undone"), so it stays in history. The client keeps the entry's version (`entries.entryVersion`, read in the write's own transaction and issued for that flow), and Undo refuses with `conflict` once the entry was voided, confirmed by a statement, matched to a bank message, linked, built on by a later cash count, or changed in any other way. SMS ingest and statement import lock the entries they may join or match (`loadPendingLines`), so neither can land on an entry Undo voided meanwhile.

Photos: stored as an `original` (`kind photo`) in Storage, attached as evidence. Nett never reads images; the user's agent extracts fields and calls `attach_receipt` with `extracted`. With no known paying account the money side is `unassigned_payment`; the SMS (§5.1 join) or statement row (§5.2 step 7) later joins it instead of duplicating.

### 5.4 Cash wallet (`entries.recordCashCount`)

ATM withdrawals fill it; manual cash spends empty it. Weekly (`profiles.cash_check_weekday`, evening) a `cash_count` question asks "How much cash do you have?". `gap = expected − counted`. Positive gap → one transaction: Cash −gap → `cash_untracked` +gap (user can split it later via `editTransaction`). Negative gap → Cash +|gap| from `other_income` labelled "Cash found". Zero → no transaction. Every count is stored in `cash_counts`.

### 5.5 People and shared bills

A person is a `person` place; its balance is who owes whom. `settlePerson` records repayments either way. Incoming money from a known person (`payee_pattern` alias on the person, matched on statement descriptions) settles their balance first. Without an alias match nothing settles automatically: an exact-amount match is only the best guess in a question (D-025): amount ≤ owed → settlement; amount > owed → settle what is owed and ask (`person_overpaid`) about the rest.

Shared-bill templates (`shared_bill_templates`): when a new purchase/statement row matches the template pattern (and place, if set), the money side is split by weights with `allocate` (largest remainder; the owner's share gets leftover cents first because the owner is weight index 0): my share → category, each person → their place (+ they owe me).

### 5.6 Refunds, FX, declines, cancellations

Covered in §5.1 and §5.2. A refund is always its own transaction linked `refund_of`; the original is never edited.

### 5.7 Projects

`transactions.project_id`. Project-tagged spending is excluded from personal Safe to spend and personal spending views; projects show a running total (Σ expense lines of tagged transactions) against an optional budget. A rule action `tag` adds a project to whatever else classifies the transaction.

### 5.8 Payday, cycles and Safe to spend (`planning`)

- **Income landing**: `onTransactionsPosted` sees a transaction with an income line from an `income_profiles.is_salary` source (or matching `payer_pattern`/expected amount ±15 %). If no cycle started in the last 10 days for it: open `pay_cycles(starts_on = txn date, ends_on = next expected payday − 1, or + default_cycle_days − 1)`, compute `savings_proposed` (fixed, or percent in basis points of the income, rounded down to the rupee), status `proposed`, raise a `savings_transfer` question (+ payday notification).
- **Confirm** (answer or `set_plan savings_decision`): create an _estimated_ transfer from → to for the amount (both lines pending; the statements clear them later), status `confirmed`. Skip → `skipped`.
- **Safe to spend today** for the current cycle (the owner's rule, D-129: last payday's income, less upcoming bills and the savings target, spread over the days to the next payday; only spending money counts):
  ```
  upcomingBills = Σ confirmed recurring charges: a current series' estimates in [today, nextPayday),
                  plus its latest passed one while unpaid (within detection's tolerance); a lapsed
                  series walked along its schedule from its missed estimate, at most two periods
                  back, through its payments (any source; a late one does not move the dates):
                  current again once every missed date is paid or skipped (a later date paid on
                  or after its date, or the date after the following one paid early; a payment
                  just before a following date that has passed, or one of two just before it, is
                  the missed date's, late), else its first unpaid date and its coming ones until
                  the following date has passed; each estimate's payment is a purchase with the
                  same merchant and amount from the cadence's tolerance before it, or any day
                  after it up to today, one each (purchases read from billsReadFrom)
  paidToday     = today's transactions that pay one of those bills, a statement's included (the
                  bill still counts today)
  spent         = Σ personal spending lines (expense places, excluding project-tagged, excluding
                  transfers/asset moves) with purchase date in [cycle.starts_on, yesterday]
  spentToday    = today's personal spending, the paidToday transactions left out (a bill counts once)
  incomeLeft    = cycle.income − savings(confirmed or proposed) − plan.reserved − upcomingBills − spent
  balanceLeft   = spending money at the start of today − upcomingBills
  available     = min(incomeLeft, balanceLeft)   (incomeLeft alone while no spending balance is known)
  nextPayday    = cycle.ends_on + 1, or tomorrow once that has passed (payday late)
  daysLeft      = nextPayday − today               (≥ 1)
  dailyBudget   = whole(available / daysLeft)
  today         = available ≤ 0 ? 0 : max(0, whole(dailyBudget − spentToday))
  overBy        = spentToday − dailyBudget when available > 0 and that is positive
  remaining     = available − spentToday
  ```
  _Spending money_ = Σ current balances of places marked `is_spendable` (bank/cash/wallet, balance known) minus amounts owed on credit cards; "at the start of today" is that now plus each of today's personal spending transactions' effect on it, cut to what it spent and never the other way (a transfer's folded fee, not the money moved; an ATM withdrawal into cash nets to its fee; money in from savings or a card's credit puts nothing back), with each card's lines counting together for the change in what it owes, split in proportion whatever their order, and a bill paid today whole, so today's spending comes off today's share once. It is unknown (not zero) until a spending bank account or wallet has a known balance. `spendableBalance` in the contract is the same sum now. `state` names the case: `no_payday`, `normal`, `limited_by_balance`, `over_today`, `used_up`, `payday_late`, each with its one-line `explanation`. `whole()` cuts down toward zero to whole currency units by the currency's exponent (`truncateToWholeMajor` in core money): the figure is a share of an estimate, so cents would be false precision, and the contract carries the cut value so every client shows the same number. No cycle yet (or the last one is stale) → `no_payday`: no number at all (`today` 0, `cycle` null, `provisional` true for installed apps), and an explanation that says "no recent payday" when the last one is stale, and asks for an account only when the person has added none (bank, card or wallet). The contract's `cycle.spentToday` and `spentPersonal` are what was actually spent, a bill paid today included. All arithmetic in integer minor units, truncating toward zero.
- **Spending money** (`accounts.is_spendable`): on for a new bank account, cash or wallet; never on a card or any other kind. The web's Settings and the iPhone's account form show its switch on bank accounts, cash and wallets. The account the plan saves into (`savings_to_account_id`, savings on) is switched off when it becomes the destination, unless the person set its switch themselves (`spendable_chosen`). Nothing switches an account back on but the person. The migration that added this switched today's destinations off once, with a `system.spending_money_off` activity row each (D-129 has the reverse).
- **Caps** only on categories the user chooses (`category_caps`), per cycle.
- **Asset sales** (`kind asset_sale`, against `asset_sales`) are never income and never start a cycle.

### 5.9 Goals and holdings (`goals`, `planning.setPlan`)

- MMF value = `units_micro × price_micro / 1e10` minor units (half-even), price from the latest `holding_prices` (manual, or set by the user's agent via `set_plan holding_price`). Stale after 7 days.
- Fixed deposit accrued value = principal + simple interest `principal × rate_bps × days / (10000 × 365)` (half-even) until maturity; reminder `reminder_days` before maturity.
- Manual asset value = last `manual_value_minor`.
- Goal target: `fixed` → `target_minor`; `per_unit` → `unit_price_minor × quantity_milli / 1000` (the moving target). With `deposit_bps`, the saving target is that share. Saved = Σ funding places' balances + funding holdings' values. Monthly saving rate = average net inflow to the funding places over the last 3 complete cycles (or the plan's savings amount if there is no history). Projected date = today + ceil((target − saved) / rate) months; null when rate ≤ 0. Updating the unit price, the savings plan or income moves the date.

## 6. Questions and rules

### 6.1 Question shape

`QuestionDraft` (types.ts): one-line `prompt` in plain words with the amount and date ("Rs 15,000.00 to K PERERA on 3 Nov. What was it?"), options best guess first (2–4) plus `{ id: 'other', action: something_else }`. Each option carries a deterministic `OptionAction`. `dedupeKey` guarantees one open question per subject (e.g. `txn:<id>:categorize`).

**Nothing before the start is asked** (D-057): `persistQuestion` returns null instead of raising a question about a transaction dated before `profiles.track_from`, whatever the path (imports, SMS, the review sweep, Undo's fresh questions, manual entries). A purchase bought before the start but posted after it is recorded (the balance needs it) and filed without a question.

Kinds: `types.ts QUESTION_KINDS`. Urgent (instant push): |amount| ≥ `profiles.push_threshold_major` in the transaction's currency, or kinds `cancel_ambiguous`, `never_posted`, `amount_mismatch`, `route_account`. Everything else waits for the evening digest. **History never pushes** (D-049): a question a statement import raises about a payment more than 14 days before the import's day (owner's zone, `importMayPush`) stays urgent (it sorts first) but sends no instant push; it waits in the queue and the digest. SMS questions are unchanged.

### 6.2 Answering (`review.answerQuestion`)

Applies the action in one DB transaction: re-classifies the transaction's non-money side, voids, routes, splits fees, records a cash count, confirms savings… Marks the question `answered` (`answered_via` = actor type). If the chosen option is `rulable` and `saveAsRule !== false`, creates a rule from the subject (§6.3) and applies it to other open questions that match (those become `auto_resolved`). The result tells the UI "Saved as a rule" with the rule id for Undo.

Answering an already-answered question → `conflict` error (idempotent clients show the existing answer).

`review.listOpenQuestions` is the one-by-one list (urgent first, then oldest), which the web app reads for a `/questions?q=<id>` link to one question. `review.getReviewQueue` groups it (§6.4); `review.answerGroup` answers a whole group.

### 6.3 Classification and rules

Order for a new money-out/in line: **(1)** active rules, most specific first (place-scoped before global, `equals` before `starts_with` before `contains`, longer pattern first, newest first); **(2)** shared-bill templates; **(3)** merchant history: the user's last 3 classified transactions with the same normalised merchant agree → reuse (confidence 80); **(4)** bank `classifyRow` built-ins (fees, interest, tax, ATM); **(5)** question.

Rule created from an answer (`deriveRule`, on the same `subjectPattern` as the question's group key, §6.4): the subject is the statement row's description once the bank confirmed the transaction, else its merchant/description (an SMS-only transaction without a merchant has none, so no rule). `match_field = merchant` when the subject has a merchant of three letters or more, else `description`; pattern = normalised merchant (equals) or the description with digits/dates/references stripped (contains); `account_id` = the subject's place for description rules, null for merchant rules, transfers included (D-049); `direction` from the amount sign. A transfer rule never applies to a transaction on the place it transfers to, nor on a place in another currency (`actionFits`, which also holds merchant history to it): that payment stays a question. Each application increments `hit_count`, sets `last_hit_at` and stamps `transactions.rule_id`.

**Undo** (`review.undoRule`): rule `active = false`, `undone_at = now`; every transaction it filed (except the one whose answer created it, unless the rule came from a group answer: `rules.source_group_key`) goes back to `uncategorised`/`unidentified` with `rule_id = null`, and gets a fresh question. Idempotent.

### 6.4 Question groups (`review.getReviewQueue`, `review.answerGroup`)

A long history import raises a question per payment; most of them are the same few merchants. Open classify questions (`categorize`, `transfer_or_spend`) are grouped by the rule their answer would teach (D-049):

- **Group key** (`questionGroupKey`, core, next to `deriveRule` on one `subjectPattern`): `m:<direction>:<normalised merchant>` or `d:<direction>:<account id>:<description pattern>`; null (always single) when no rule can be derived. A rule derived from any member matches every member (property test). Stored in `questions.group_key`, set as questions are raised and refreshed whenever a transaction is posted or changes (`afterPosted`: a statement row confirming an SMS can change the subject). Questions raised before the migration: `scripts/backfill-question-groups.ts` (idempotent; audits only owners it changed).
- **Groups**: two or more open questions with one key, one kind and one currency. When one key splits by kind or currency, each part's key gets `#<kind>#<currency>`. `getReviewQueue(ctx, { limit })` → `{ groups, singles, progress, heldMessages? }` (`heldMessages`: the 20 bank SMS most recently held over a possible bank feed duplicate in the last 31 days, counted from when each was held, again too, present only when there are any, D-128): groups sorted by total (absolute), then count, then key, each with the newest member as the representative (its options, best guess and up to three sample transactions); singles in the one-by-one order; `limit` caps both, groups first, but while there are groups `min(10, singles, limit - 1)` slots stay for singles (`queueSlots`), so a long history never hides every single question.
- **Progress** ("Teach Nett: taught of total", `engine/backlog.ts`): every question records when it left `open` (`questions.resolved_at`, stamped by a trigger however it was resolved). From when each question was raised and resolved, a key (group key, kind, currency, as the queue groups them) is a group while two or more of its questions are open at once. The **backlog** is the run of overlapping groups that reaches today: it starts when the earliest of them formed and ends once none is open (progress is then null, and the next group starts a new backlog). total = keys that formed a group in the backlog, each once; taught = those with no open group now. So, within a backlog, answering a group raises taught and keeps total, answering a single changes nothing, new groups raise total, and only Undo lowers taught (or, for a group taught in an earlier backlog, adds it to this one); a property test over random imports, answers and Undo holds it to that.
- **`answerGroup(ctx, { groupKey, answer, questionId? })`**, one transaction: lock the open questions with the key, recompute the group (`not_found` when none is open; `invalid_input` for a malformed key, one member left, or a plain key that has split since). Option ids are positions in one question's list, so an `optionId` answer must carry `questionId`, the representative the client read it from, and is resolved against that question while it is still an open member (otherwise `invalid_input`: read the queue again); a custom answer needs none, and the web sends the option's action as custom. The answer must file the payment (categorize, person, split, transfer, income) and always saves a rule (`saveAsRule: false` → `invalid_input`). Every other member is answered first exactly as `answerQuestion` would (answered, filed at full confidence), then the representative's answer saves the rule once (`source_group_key` set), which also files waiting payments outside the group; every member's transaction is stamped with the rule, and every member stores the resolved action (`{ custom, saveAsRule: true }`), never an option id. Any member that cannot take the answer rolls the whole group back. Undo sends every member back to review.

## 7. Server layer

### 7.1 Request context

`withUser(sql, actor, fn)` (db.ts) is the only door to user data: it opens a transaction, `set local role authenticated`, sets `request.jwt.claims.sub`, and for read-scoped agents `set transaction read only`. Use-cases receive `Ctx { tx, actor, userId, now, blobs }` and never see the raw pool. `audited(sql, actor, call, fn)` wraps every MCP tool call, ingest call and web mutation with an audit row (outcome ok/denied/error) written in its own transaction.

`system.ts` modules are the only ones using the raw connection: `src/system.ts` (token resolution through `nett.resolve_*_token`, security definer, job enumeration, the deletion follow-ups) and an area's own `src/<area>/system.ts` (today `news/`, D-188), each calling security-definer functions only. `db.ts` opens every user's transaction from it. A unit test (`packages/server/test/unit/raw-pool.test.ts`) checks this syntactically: outside those files, no tagged template, `.unsafe(`, `.begin(` or `.reserve(` (optionally chained, `deps.sql?.unsafe`) may run on a name the file binds to the pool (annotated `Sql`, `postgres.Sql`, `import('…').Sql`, `ReturnType<typeof postgres>` or an alias of one, inline-typed or not; destructured as a pool member, `const { sql } = deps`; or declared to be one, `const db = ctx.sql`, typed or not (`const db: typeof ctx.sql = ctx.sql`), either branch of a ternary, one of several declarators), nor on any member declared with a pool type anywhere in the packages (`deps.sql`, `ctx.sql`) or set to one in an object (`{ handle: ctx.sql }`). A sample of every shape it must catch keeps the check honest. It cannot follow a pool through a name none of these shapes binds (a function's return value, a member declared under another type's name); that would take the type checker, so review still owns it.

Connections: Next.js on Vercel → Supavisor **transaction pooler** (`DATABASE_URL`, port 6543, `prepare: false`). Two pools per instance (D-061): page reads (`getReadSql`, 4) and writes (`getSql`, 3: Server Actions, route handlers), each giving up on a busy pool in time (reads 8 s, writes 15 s, `acquireTimeoutMs`) before anything runs. `nett_app` statements, lock waits included, stop at 15 s; reads also have a 20 s client limit for a silent connection (writes do not: a `COMMIT` cut short has an unknown outcome). Edge Functions → `NETT_DB_URL` (the `nett_app` role, never the injected `SUPABASE_DB_URL`, which is `postgres` and bypasses RLS). In the web app every promise that opens a transaction (`withUser`, `audited`, route handlers) goes through `keepAlive` (`apps/web/src/lib/server/db.ts`), which registers it with Next's `after()`, so Vercel never suspends an instance mid-transaction. Backstop: `nett_app` has `idle_in_transaction_session_timeout = 30s` (D-035).

### 7.2 Errors

Use-cases throw `NettError(code)` (`errors.ts`): `not_found`, `invalid_input`, `permission_denied`, `conflict`, `unsupported`, `rate_limited`, `ai_unavailable` (raised only through `aiUnavailable(reason)`, `detail.reason` one of `off`, `cap`, `outage`, `timeout`; the caller falls back to a question, `docs/ai.md` §9). Adapters map them: web → inline error states; MCP → tool error result with a plain message; ingest → HTTP status; app API → its status per code (`ai_unavailable` is 409, never 5xx).

### 7.3 Writing rules for use-cases

- Validate inputs at the boundary (zod in MCP/web adapters; use-cases re-check invariants they rely on).
- Build `TxnDraft`s in core, `assertBalanced` before writing; the DB checks again at commit.
- Never trust ids from input without reading them through RLS (a missing row is `not_found`, never a leak).
- Keep every use-case in one transaction. External effects (push, storage upload) happen before (upload, idempotent path) or after commit (notifications go through the outbox).
- The one manually armed APNs sandbox test first commits its attempt record. It then locks the exact development registration and current sign-in during a request bounded to ten seconds (D-125). The lock serializes send with sign-out and token takeover. Routine notifications still use the outbox.
- The explicitly approved sandbox outbox target uses the same bounded registration and sign-in locks during provider I/O. Its per-alert attempt is committed before the send, so recovering a lease after an uncertain response cannot repeat the APNs request (D-127).
- A route handler that signs a browser in from posted data (`POST /auth/continue/session`, through `lib/auth/link-post.ts`) accepts only a same-site `Origin` (login CSRF), reads only a plain form of at most 16 KiB, treats a throw from Auth as a refusal and an outage (`AuthUnavailableError`) as "couldn't reach sign-in", writes the session cookies onto its own redirect, answers `no-store`, and never logs or redirects with a token. A session that sat in a URL never becomes the browser's: it is ended and replaced by one minted on the server.
- No page answers differently for a secret it was handed without spending it through Supabase Auth (an oracle: a link's hash is `sha224(email + 6-digit code)`).

## 8. Platform

### 8.1 Web auth

Supabase Auth via `@supabase/ssr` cookies.

- **Sign-in is a 6-digit code by email** (D-046), because a link opens Safari and leaves the installed PWA signed out. "Email me a code" calls `signInWithOtp`; the same email carries the one-tap link (`/auth/continue`). The code is checked in a server action (`verifyOtp`, type `email`), which sets the cookies on this origin. "I have a code" takes a code asked for on another device. Codes are 6 digits and live 15 minutes; templates and settings come from `supabase/templates/` and `supabase/config.jsonc`, pushed to the hosted project by `scripts/auth/push-email-config.ts` (`docs/email.md`).
- **Email links work in whichever browser opens them** (D-046 as amended). On the free tier the email's link is always Supabase's `/verify`, and `@supabase/ssr` always asks for PKCE, whose code only the asking browser can exchange: links opened in a mail app's browser, or in Safari after asking from the Home Screen app, failed. So the email is sent from a plain `supabase-js` client with `flowType: 'implicit'` and no session (`lib/supabase/email-link.ts`), redirecting to `/auth/continue?next=…`. `/verify` puts a whole session in the URL fragment. The landing page reads it, removes the fragment from the address bar and the tab's history at once (the browser's own history database still keeps the URL), and shows **Continue as <full address>**, read from the token unverified, for display only.
- **The tap swaps the session** (`POST /auth/continue/session`, `lib/auth/continue-session.ts`). The page posts only the access token. Auth verifies it (`/user`); the link's session is ended (`/logout?scope=local`); then, only for a session an email link made at most 15 minutes ago (`amr` `otp`), whose `sub` is the user Auth reports, and never the demo workspace (`profiles.is_demo`; anyone can hold a fresh demo session), a fresh session is minted on the server the way demo sign-in is (Admin `generate_link`, `verifyOtp`) and only its cookies, and its passkey offer, go onto the 303 to a safe `next`. Refused: `/sign-in?error=link-spent`; Auth or the database unreachable: `link-unavailable`; both keep `next`.
- **Login CSRF is made visible, not impossible.** A link carrying someone else's session shows their full address on the button, so the person can refuse it. A session an email link did not make in the last 15 minutes is refused, but one the sender made for their own account just now passes every server check: only the person reading the address stops it.
- **An ended session stops working everywhere in the app.** `getClaims` checks only a token's signature, so `getSessionUser` also asks `nett.sign_in_session_is_active` (the session exists in `auth.sessions`, belongs to the token's `sub`, is a sign-in rather than an OAuth client's, and is before `not_after`, D-118; through `system.ts`, once per request) and treats an ended session as signed out. When Auth or the database cannot answer, the check is unknown: nobody is signed in (fail closed), nothing is ended, and the page shows its error state (`requireUser` throws). The migration must be applied before the web app that calls it. For a signed-out browser `requireUser` goes through `/auth/session-ended`, which clears a dead session's cookies so the proxy (signature only) stops sending the browser away from `/sign-in`; a live session, or one that could not be checked, is left alone there. Sign out ends every session of the account (supabase-js's default global scope).
- **Only a person's own sign-in is a web session** (D-111). Supabase Auth signs an MCP client's OAuth access token with the same keys, issuer, audience and role as a sign-in, and backs it with a live session; only its `client_id` tells it apart. `signInClaims` (`packages/server/src/platform/sign-in-claims.ts`, the app API's check too) refuses it, and an anonymous user, any role or audience but `authenticated`, and a `sub` that is not a UUID, wherever the web reads a token: the session check (pages, Server Actions, route handlers), the proxy and the email-link Continue. Such a cookie is signed out (sent to `/sign-in`), never a web actor. The session check refuses a client's session row as well (`oauth_client_id` set), a second layer behind the claims (D-118).
- **Other email-link routes.** `/auth/callback` still exchanges PKCE codes from emails sent before the change, where the browser holds the verifier; without it, `/sign-in?error=link-here` (`lib/auth/callback.ts`). `/auth/confirm` is retired: a GET verifies nothing, looks nothing up, and sends every request to `/sign-in` keeping a safe `next` (it used to name the account for a live token hash: an oracle for guessing links). The journeys sign in the way a real email does: an Admin-minted `/verify` link, then Continue.
- **A failed link says what to do** (`signInErrorMessage`): the link was used or expired, perhaps by a mail app or link scanner (`link-spent`, also the old `link`), was opened in another browser than the one that asked (`link-here`, PKCE links only), or sign-in could not be reached (`link-unavailable`); then a passkey, then one new link, because every email spends the hourly limit. No message sends anyone to a particular browser.
- **Refusals say which limit and when** (`apps/web/src/lib/auth/limits.ts`, from Supabase's `status`, `code` and `message`): the same address within 60 s (the real seconds, counted down), the project-wide hourly mailer limit (the oldest send in the last hour + 1 hour, from `nett.auth_email_sends`: when only, no address or user, written through `system.ts`, pruned after a day), and too many requests from one IP.
- **Track from and Start over** (D-057). Settings › Profile says "Nett starts counting from 1 Nov" with the shared DatePicker to change it (`updateProfile({ trackFrom })`, today or earlier; a change applies to what arrives afterwards). Onboarding's first step shows the same, and its Continue saves the first of this month when none was chosen. Settings › Start over lists what it deletes and keeps (`workspace.startOverList`, the reset's own lists), with what each deleted line holds today in things ("1,204 transactions": `workspace.startOverCountText` over `countStartOverThings`); offers the first day Nett counts afterwards (the shared DatePicker, any day up to today, the first of this month until changed; D-114); confirms through the ConfirmSheet with the typed phrase "start over" and sends what was typed with the day (`@nett/core` `typed-phrase.ts`, the sheet's own rule; the action refuses anything but the phrase, and a day that isn't one), runs `workspace.resetWorkspace` from that day, removes the owner's stored files after the commit (`platform/start-over-files.ts`: a failure is logged and recorded as `web.start_over_files`, which the daily clean-up retries, D-119), and lands in onboarding. Its limit's refusal keeps the server's words, as the app shows them ("You started over 3 times in the last hour. Try again in 20 minutes."). The demo refuses it.
- **Delete account** (D-107). Settings › Delete account lists everything that goes (every Start over list, deleted and kept), confirms through the ConfirmSheet with the typed phrase "delete my account", and runs `accountDeletion.deleteAccount`, the use-case the iPhone app's API shares, with what the person typed: the use-case refuses anything but the phrase (`@nett/core` `typed-phrase.ts`, the sheet's own rule). In order: revoke phones, agent tokens and OAuth grants and delete push subscriptions and iPhone push tokens (one transaction as the owner; the demo is refused); remove the owner's stored files; delete the auth user through the Admin API, which cascades every row and ends every session, then check on the system path that it is gone (`authUserExists`: Auth's answer can be lost); purge Supabase Auth's audit log of the person (`purgeAuthAuditLog`) and sweep the files again. Every database step waits at most `acquireTimeoutMs`, and every call to Storage or Auth at most `stepTimeoutMs` (its requests cancelled at the deadline), so no step hangs. A stop leaves an account that can still sign in, says what is already gone, and is finished by trying again; a check that can't be made says "couldn't confirm", never "still here". On `deleted` (or `already_deleted`, when another tab won the race) the action clears this browser's cookies and redirects to the public `/account-deleted` (or `/account-deleted/files-left` when the sweep after the account failed). A signed-out tab's next Server Action call is sent to sign-in by the proxy as an action redirect (`x-action-redirect`), never a 307 the action client can't read.
- **Passkeys** (Supabase native, `signInWithPasskey`) are discoverable: GoTrue asks for `residentKey: required`, so "Sign in with a passkey" needs no email. Add one in Settings, where each can also be renamed (GoTrue `PATCH /passkeys/:id`, up to 120 characters, as the iPhone app) or removed, or from the card the shell shows once after a code or link sign-in (a short-lived cookie bound to the new session's id; never in the demo, never without a platform authenticator; "Not now" kept on the device for 30 days).

Server components/actions resolve the user with `supabase.auth.getClaims()` (verifies the JWT against JWKS), `signInClaims` (a person's own sign-in, D-111) and `nett.sign_in_session_is_active` (the session still exists and is the token user's own sign-in, D-118), only for a real request: `getSessionCheck` awaits `connection()` first, so a link's App Shell prefetch (a prerender in which `cookies()` resolves) never verifies a token, queries the database or schedules `after()` work (D-060). Then they call use-cases with `withUser`. Demo workspace: a seeded user (`profiles.is_demo`); "Explore the demo" mints the session server-side (Admin `generate_link` → `verifyOtp`, only for an account that is the demo workspace), so no shared password exists (the iPhone app gets the same one-time token from the app API's `POST /v1/demo/session` and verifies it with Auth itself); device/token creation and push subscriptions are refused in the demo; the nightly reset re-asserts the demo account and re-anchors its story to end yesterday.

### 8.2 Ingest endpoint (`supabase/functions/ingest`)

```
POST https://<ref>.supabase.co/functions/v1/ingest
Authorization: Bearer nett_dev_<32 base62>
Content-Type: application/json
{ "text": "<sms text>", "sender": "COMBANK", "received_at": "2026-11-17T14:36:02+05:30",
  "delivery_id": "0b6f4f3e-5a52-4b7e-9d21-3f0c1d2e4a51" }
```

- Token = per-device, write-only. Lookup by sha256 via `nett.resolve_device_token`. Revoked/unknown → 401 (constant-time path, no detail). The lookup sets the device's `last_used_at`, which Settings → Devices shows as "Used by your shortcut · last seen …". A device no request has used yet can get a new token (`access.reissueDeviceToken`; the old one stops working): the Shortcut guide sets up the device its link names (Settings → Set up the Shortcut) that way, so one setup makes one device; without a link it makes a new device (D-056). `access.renameDevice` keeps the token.
- Limits: body ≤ 4 KB, `text` ≤ 1,000 chars, ≤ 30 requests/minute/device (429, atomic counter: holds under bursts), `received_at` within 7 days.
- `sender` is optional. Missing, null, blank or a name longer than 32 chars counts as no sender: the text is then stored only when it is an alert of a bank the user has (§5.1 step 3). A number-shaped sender is never routed by content, whatever its length.
- `delivery_id` is optional (D-133): the phone's id for this one message, a UUID string of at most 64 characters in either case (not the nil UUID), else `400`. Missing or null is none. The same id with the same text (byte for byte) again within 31 days answers `200 {"status":"duplicate"}`, like any duplicate; the same id with another text is stored as its own message, flagged in the audit log only (§5.1 step 2). A retry must resend its text unchanged.
- The Shortcut's test alert (`NETT-TEST`, after the token check and rate limit) → `202 {"status":"test"}`, audited as `ingest.test`, nothing stored.
- OTP → `202 {"status":"dropped"}`: nothing is stored or logged except an audit row without the text. A text no bank of the user's reads is likewise never stored (D-030, D-048).
- Success → `202 {"status":"accepted"}` or `200 {"status":"duplicate"}`. **The response never contains ledger data.**
- Audit row per call (`ingest.sms`), with outcome but never the SMS text. Its `sender` is a bank sender id, `none` or `other`: never a contact's name or number.
- The signed Shortcut that calls this endpoint is served publicly at `/shortcuts/nett-v<version>.shortcut` (`docs/shortcut.md`). Since v4 it carries its own Message trigger (iOS 27), which arrives switched off until the person turns it on. Its first request asks once whether it may connect to this host; "Send a test" is where the guide has that answered.

### 8.3 MCP server (`supabase/functions/mcp`)

Remote MCP, streamable HTTP, stateless (`@modelcontextprotocol/server` v2 `createMcpHandler`). URL: `https://<ref>.supabase.co/functions/v1/mcp`. Two bearer types:

1. **Personal access tokens** `nett_pat_…` (Settings → Agents): scope `read` or `read_write`, revocable, `last_used_at`, optional expiry (Settings and the iPhone app offer Never, the default, After 30 days, After 90 days or After a year; the list says the day, then "Expired."); sha256 lookup via `nett.resolve_agent_token`.
2. **OAuth 2.1** via Supabase Auth's OAuth server (dynamic client registration, PKCE). The function serves RFC 9728 protected-resource metadata and a `WWW-Authenticate` challenge; access tokens are Supabase JWTs verified against the project JWKS (issuer, audience `authenticated`, expiry), carrying `client_id`. Their session must still be live and be the user's grant session for that client (`nett.client_session_is_active` through `system.ts`, asked before the grant, D-118): after Sign out everywhere or account deletion the client's token is refused at once with the expired token's `401 invalid_token`, not up to an hour later. When the database can't answer within 8 s, that's `503` with `Retry-After`, as for the key set below, logged through `onSessionCheckError`. Nett's consent page `/oauth/consent` lets the user pick `read` or `read_write` and records it in `oauth_grants`; a client without an active grant is denied. When the JWKS cannot be read (Auth down or slow, a non-200, junk, a malformed set, unreachable), the token is checked neither way: `503` with `Retry-After` and no challenge, never `401 invalid_token`, so a client retries instead of dropping or re-authorising its connection. A bad signature, issuer, audience, expiry or unknown key is still `invalid_token`.

Every tool call → `audited(..., { action: 'mcp.<tool>' })`. Write tools with a read scope → `permission_denied` before running (and the read-only transaction would refuse anyway).

### 8.4 Notifications and push

Use-cases call `notify.enqueueNotification` (outbox row, same transaction). The Node dispatcher at `/api/push/dispatch` claims unsent rows with a 15-minute lease and settles a row after any target accepts or no target can retry. Web push uses VAPID and sends up to four requests at once outside transactions. It drops dead subscriptions (404/410) and accepts endpoints only for supported providers (FCM, Mozilla autopush, Apple and Windows WNS), up to ten per owner. Native APNs can target one approved current sandbox binding (D-127). pg_net wakes dispatch on urgent rows and pg_cron sweeps every five minutes. Notifications retain the one-day queue lifetime and their existing privacy limits.

### 8.5 Scheduled jobs

pg_cron (hosted) → `POST /api/cron/tick` (hourly, `CRON_SECRET`): per owner in their time zone: evening digest at `digest_hour`, weekly cash check, `review.runReviewSweep` (never-posted estimates, stale MMF prices, FD maturity reminders), demo reset at 03:00. Once per tick, across owners through `system.ts`: the AI proposals' sweep (`nett.ai_sweep_proposals`: expired Explain proposals and open ones whose question closed deleted, a confirmed proposal's words cleared after 30 days; `docs/ai.md` §6, D-122).

pg_cron → `POST /api/cron/storage-sweep` (daily at 21:37 UTC, `CRON_SECRET`; D-119): the clean-up of stored files nothing owns (`platform/storage-sweep.ts`). It removes the folders of owners no longer in `auth.users` and retries Start over's failed file removals, never touching a file younger than a day, with caps per run and a run record in `nett.storage_sweeps`. Every run is a dry run until `NETT_STORAGE_SWEEP=delete` (Production only), and part 1 refuses to delete when too many owners look gone at once.

### 8.6 Storage

Private bucket `originals`, no storage policies: only server code (service key) reads/writes. Paths are `<owner_id>/…`, chosen by server code. The UI gets short-lived signed URLs after an RLS-checked lookup of the `originals` row. Files nothing owns any more (a deleted owner's late upload, Start over's failed removal) are removed by the daily clean-up (§8.5, D-119); a new bucket joins its `SWEPT_BUCKETS`.

### 8.7 Environment

| Var                                                                | Where                        | Notes                                                   |
| ------------------------------------------------------------------ | ---------------------------- | ------------------------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | web                          | public                                                  |
| `DATABASE_URL`                                                     | web (server)                 | Supavisor transaction pooler                            |
| `SUPABASE_SECRET_KEY`                                              | web (server), functions      | storage + admin; never shipped to the browser           |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`           | web                          | push                                                    |
| `CRON_SECRET`                                                      | web + DB vault               | cron/dispatch auth                                      |
| `NETT_STORAGE_SWEEP`                                               | web (server)                 | `delete` (Production only): clean-up removes            |
| `DEMO_USER_EMAIL`                                                  | web (server), functions      | turns the demo on; session minted server-side           |
| `NETT_DB_URL`                                                      | functions                    | `nett_app` role; never `SUPABASE_DB_URL`                |
| `SUPABASE_URL`                                                     | functions (auto)             |                                                         |
| `NETT_APP_URL`                                                     | functions                    | links in tool results                                   |
| `OPENAI_API_KEY`                                                   | web (server), functions      | AI (D-117); server secret, never a client               |
| `REVENUECAT_WEBHOOK_AUTH`                                          | functions (`billing`)        | the webhook's Authorization value (billing.md)          |
| `REVENUECAT_SECRET_KEY`, `REVENUECAT_PROJECT_ID`                   | functions                    | RevenueCat v2; `billing`, `jobs` only                   |
| `NETT_BILLING_ENFORCE`                                             | functions (`mcp` today)      | `on`: subscription check and AI pause; off              |
| `JOBS_SECRET`                                                      | functions (`jobs`), DB vault | pg_cron's bearer for `/jobs/hourly` (D-180)             |
| `RESEND_NEWS_API_KEY`                                              | functions (`news`, `jobs`)   | Resend's full-access key; required for `news`           |
| `RESEND_WEBHOOK_SECRET`                                            | functions (`news`)           | Resend webhook's `whsec_…`; unset: 401s                 |
| `NEWS_TOKEN_SECRET`                                                | functions (`news`, `jobs`)   | unsubscribe links, IP keys; required for `news`         |
| `NEWS_DAILY_CAP`                                                   | functions (`news`, `jobs`)   | sends a UTC day; optional, default 40                   |
| `NEWS_SITE_URL`                                                    | functions (`news`, `jobs`)   | the website's origin; optional, default nettsavings.com |

Env is read in exactly one module per runtime (`apps/web/src/env.ts`, `supabase/functions/_shared/env.ts`) and validated at startup.

`OPENAI_API_KEY` is optional. Each runtime's env module passes it into `AiPorts` (`openAiPorts`, phase B2's OpenAI adapter); since B2 the MCP function does (`supabase/functions/_shared/env.ts`), and the web and the app function add it with the routes that call the model. Unset, the runtime has no model and the AI gate answers `off` (`packages/server/src/ai/gate.ts`, D-121), so Nett runs on rules and questions alone. It is never logged, never in a client bundle and never in a test: tests pass a model double.

## 9. MCP tools

Schemas: `packages/mcp/src/schemas.ts`. All amounts in inputs and outputs are integer minor units with a currency (`{ "minor": 125000, "currency": "LKR" }` = Rs 1,250.00); outputs also include a formatted string.

| Tool                   | Scope      | Server call                             |
| ---------------------- | ---------- | --------------------------------------- |
| `get_balances`         | read       | `accounts.getBalances`                  |
| `list_transactions`    | read       | `transactions.listTransactions`         |
| `get_spending`         | read       | `planning.getSpending`                  |
| `get_review_queue`     | read       | `review.getReviewQueue` (groups first)  |
| `get_people_balances`  | read       | `accounts.getPeopleBalances`            |
| `get_safe_to_spend`    | read       | `planning.getSafeToSpend`               |
| `get_goals`            | read       | `goals.getGoals`                        |
| `get_holdings`         | read       | `goals.getHoldings`                     |
| `get_import_status`    | read       | `imports.getImportStatus` / `getImport` |
| `list_memory`          | read       | `ai.listMemory`                         |
| `add_transaction`      | read_write | `entries.addTransaction` (source agent) |
| `resolve_question`     | read_write | `review.answerQuestion`                 |
| `resolve_group`        | read_write | `review.answerGroup` (saves a rule)     |
| `add_rule`             | read_write | `review.addRule`                        |
| `undo_rule`            | read_write | `review.undoRule`                       |
| `import_statement`     | read_write | `imports.importStatement` (base64 file) |
| `preview_bank_feed`    | read       | `bank-feed.previewBankFeed` (no writes) |
| `apply_bank_feed`      | read_write | `bank-feed.applyBankFeed` (one receipt) |
| `get_bank_feed_status` | read       | `bank-feed.getBankFeedStatus`           |
| `record_cash_count`    | read_write | `entries.recordCashCount`               |
| `attach_receipt`       | read_write | `entries.attachReceipt`                 |
| `settle_person`        | read_write | `entries.settlePerson`                  |
| `set_plan`             | read_write | `planning.setPlan`                      |
| `explain_question`     | read_write | `ai.explainQuestion` (audits itself)    |
| `answer_proposal`      | read_write | `ai.answerProposal` (audits itself)     |
| `confirm_proposal`     | read_write | `ai.confirmProposal`                    |
| `undo_proposal`        | read_write | `ai.undoProposal`                       |
| `remember_proposal`    | read_write | `ai.rememberProposal`                   |

28 tools. `resolve_group` and `list_memory` are audited once per call with a count (questions resolved, facts read), never words; `confirm_proposal`, `undo_proposal` and `remember_proposal` with counts or flags. `explain_question` and `answer_proposal` call OpenAI for up to about 15 s, so they run outside `audited` (no transaction around the call, no retry) and write their own one audit row under `mcp.<tool>` (`docs/ai.md` §10.4); the text an agent sends goes to OpenAI like the person's own words, and their descriptions say so. An AI error names its reason, a proposal refusal its refusal (`Error (ai_unavailable: cap)`, `Error (conflict: stale)`, and in the structured content). Not exposed: deleting originals, editing confirmed statement rows, changing checkpoints, and editing or deleting what Nett remembers, the AI switch and consent (the person's own choices, `docs/ai.md` §10.5).

The [bank feed tools](bank-feed.md) keep observations and receipts separate from statement verification. Preview uses read-only credential resolution and a read-only transaction without an audit write. Apply can post independently identified booked movements and records canonical source links and receipts. The account posting lock and source evidence serialize SMS, manual entry, receipts, savings confirmations, feed and statement reconciliation (D-070's lock table). Every source asks whether a line could be the same movement with the statement matcher's own scoring (D-128). Ambiguous matches hold without posting, and held SMS show in the review queue. Feed apply does not clear a line or advance statement verification.

## 10. Web app

Routes: `/` Home · `/timeline` (+ `?t=<id>` sheet) · `/questions` · `/import` (+ `/import/<id>` result) · `/spending` · `/people` · `/plan` (this payday's proposed savings, moved or skipped there too, each confirmed; payday, caps (removing one offers Undo), goals, holdings, projects, shared bills; income, goals, projects and shared bills are added and edited, a project's status is Active, Done or Archived) · `/rules` (active rules newest first, undone ones apart in a muted Undone section; after Undo a row gives the server's count and Go to Questions) · `/settings` (profile, accounts, devices, agents & tokens, notifications, passkeys, audit log, Start over, Delete account; `/settings/shortcut` Connect your iPhone) · `/onboarding` · `/sign-in` · `/auth/callback` · `/oauth/consent`. Public, signed out: `/terms` · `/privacy` · `/support` (drafts marked "not yet in effect" until the owner approves them, D-108) · `/account-deleted`. Mobile-first (390 px), first-class at 1440 px, light + dark. The bank and wallet picker (onboarding and Settings → Accounts) is `[combobox] "Bank"` / `"Wallet"`, opening `[searchbox] "Search banks"` / `"Search wallets"` over `[option]` rows named by the full name only (D-130; search still matches short codes and aliases): a bottom sheet on phones, a popover from 768 px. Logos render only through `<img>` (sources and rules: `docs/brand-sources.md`). Opened on their own, `/institutions/*` files carry a lock-down CSP (`lib/institutions/files.ts`).

**Questions** (`/questions`, Home's card) read `review.getReviewQueue`:

- **Groups first.** Each group is an `[article]` named by its label, saying "<n> times · Rs <whole> · <months>", with the representative's rulable options, best guess first. One tap calls `answerGroupAction` (the `resolve_group` schema, through `mutate`) with the option's action as `custom`, never its id: ids are positions in the newest member's list, which can change before the tap lands, and the toast reads "Filed <n>", the saved rule, and Undo. "Something else" files a group only where a rule can follow.
- **Progress.** The section heading is "Teach Nett: <taught> of <total> merchants". It counts groups answered here until the server catches up, and stays at all taught once the last one is done (the server then reports none). The group list is always rendered, so it keeps that through the refresh. "Filed <n>" is the card's count; anything else the rule filed is said apart.
- **Singles.** Every other question, one by one as before, in the `[region] "One at a time"`.
- **Held bank messages.** `heldMessages`, when there are any, as "Bank messages kept aside": the amount, direction and day, and the server's words (D-128).
- **Links.** A `?q=<id>` link opens the one-by-one list, because the question may be a member of a group.
- **Home and badges.** Home's card shows the top group when there is one. Nav badges count one per group plus one per single.

**Dark theme.** The owner's "Deep forest" (D-051): page `#070C0A`, surfaces `#0E1512` and `#141D19` told apart by `#1E2923` hairlines, text `#E8EFEA`, muted `#A9B6AE`, mint `#86E3A8` with `#06130C` on it. Disabled controls use the muted fill and subtle text, not opacity. `lib/theme/tokens.test.ts` holds every text pair, chip, toast and control border to WCAG AA in both themes. Design system tokens in `apps/web/src/styles/tokens.css`; ink `#0E1A14`, mint `#86E3A8`. Tabular numerals for every amount (`formatMoney`).

**Controls and actions.** Nett draws every control itself; the browser draws none (D-054).

- **Primitives** in `components/nett/`: `Select` (and its searchable form), `DatePicker`, `SwitchField`, `Segmented`, `ConfirmSheet`, `ActionButton` and `ChevronLink`.
  - The choosers open a bottom sheet on phones and a popover from 768 px.
  - `lib/guards/native-controls.test.ts` fails the build on any native select, date, time, checkbox, radio, range or colour input in `apps/web/src`.
- **Actions** (D-055, audited in `docs/ACTIONS.md`):
  - labels say the outcome;
  - what cannot be undone goes through the ConfirmSheet;
  - toasts with Undo or View stay 10 s (`lib/feedback/toasts.ts`);
  - navigation shows the accent and a chevron.

## 11. Testing

| Layer                                                                                                 | Where                           | Runs                                    |
| ----------------------------------------------------------------------------------------------------- | ------------------------------- | --------------------------------------- |
| Parsers (fixtures)                                                                                    | `packages/core/test/parsers/**` | `bun run test`                          |
| Money, ledger invariants (property-based), reconciliation scenarios, rules, questions, planning maths | `packages/core/test/**`         | `bun run test`                          |
| Use-cases against Postgres, RLS isolation (two users)                                                 | `packages/server/test/db/**`    | `bun run test:db`                       |
| MCP tool contracts (schemas, scopes, outputs), auth                                                   | `packages/mcp/test/**`          | `bun run test` / `test:db`              |
| UI units                                                                                              | `apps/web/src/**/*.test.tsx`    | `bun run test`                          |
| Acceptance journeys 1–10, mobile + desktop                                                            | `e2e/**`                        | `bun run e2e` (local or `E2E_BASE_URL`) |

Test hygiene for `isolate: false` is in `AGENTS.md`.

### Reset (`workspace.resetWorkspace`, D-057)

One transaction as the owner. First the owner's profile row is locked (`FOR UPDATE`), so every reset of one owner queues there and takes its locks in one order, then at most `RESETS_PER_HOUR` (3) `workspace.reset` rows may be in the last hour, whoever made them (web, app API, script): else `rate_limited` with `detail.retryAfter`, the seconds until the hour holds fewer than the limit (D-114). Then the first day (`requireTrackFrom`) and the demo. Then `nett.reset_my_workspace` (security definer acting on `auth.uid()` only): `nett.wipe_owner_rows` deletes every owner table except `nett.workspace_kept_tables()` (profiles, devices, ingest_rate, agent_tokens, oauth_grants, push_subscriptions, audit_log), sets `track_from`, clears onboarding, and re-creates the system places and categories with `bootstrap_owner`. The demo wipe uses the same function, keeping only the profile. A DB test fails when an owner table is in neither list. One `workspace.reset` audit entry carries counts only; `workspaceCounts` is the dry run, per table, and `countStartOverThings` the same in things a person counts, named on the tables that hold them (`WORKSPACE_TABLES` `things`; never the places a reset brings back). `scripts/reset-workspace.ts --owner <uuid> [--track-from] [--keep-sms-since <iso> --restore-accounts] [--apply]` runs it from the command line in one transaction: the owner's phones are locked (an SMS sent meanwhile waits for the commit), the SMS and the money-account setup are read into memory only, the wipe runs, the accounts are re-created and the SMS replayed through the real ingest. A dry run (the default) is that transaction rolled back, so it reports exactly what `--apply` would do; `--apply` also rolls back ("refused") when the wipe left more than a new user has or a kept SMS would not come back. Stored files are removed after the commit; the report holds counts only.

## 12. Deploy

- Supabase project `qvyiwmqswyertmqhqugc` (Mumbai, ap-south-1): `supabase db push`, `supabase functions deploy ingest mcp --use-api`, `supabase config push` (auth, OAuth server, passkeys), secrets via `supabase secrets set`.
- Vercel (personal scope `anuhas-projects`), project `nett`, functions region `bom1`; env vars per §8.7.
- Demo workspace seeded with `bun run seed:demo` against production; no other data.
