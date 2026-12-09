# Nett AI: questions and memory (design)

Batch 1 of 3: AI categories, "Something else" in the person's own words, memory, consent and the switch, and admin panel v1. The decisions are recorded in [D-117](DECISIONS.md#d-117-ai-proposes-code-decides-and-the-person-confirms). The contract types are `packages/server/src/contracts-ai.ts` (questions, proposals, memory, profile, use-cases) and `contracts-ai-model.ts` (what goes to OpenAI and what comes back). The disclosure copy has one source, `packages/core/src/ai-disclosure.ts`.

Phase A (this document and those types) ships no behaviour: no OpenAI calls, no migrations, no routes, no UI. Phase B1 ([D-121](DECISIONS.md#d-121-ai-phase-b1-one-migration-for-the-whole-schema-a-two-part-gate-and-memory-edits-that-clear-stale-pre-fills)) adds the whole schema, the switch and consent, the gate and the spend cap, and memory. Phase B2 ([D-122](DECISIONS.md#d-122-ai-phase-b2-proposals-checked-by-code-a-model-call-outside-every-transaction-and-memory-that-never-offers-a-stale-pre-fill)) adds the explanation call behind `AiModelPort`, the validator and the preview, explain, answer, confirm, undo and remember, memory proposals, the sweep and the five MCP tools. §14 lists the phases.

## 1. Ownership

- **Web side:** the core use-cases (pipeline, proposals, memory, consent), MCP, the web app and the admin panel.
- **iPhone side:** the app API's thin wrappers and their fixtures, and the app.
- **Shared names:** a use-case, its MCP tool and its app API audit action share one name (§10).

## 2. Principles

1. **The model only proposes.** It never changes an amount, a balance, a link or reconciliation. Code validates every proposal. A category is filed automatically only above strict thresholds (§3.4). Everything the person explains in their own words waits for their Confirm, and Undo takes it back.
2. **Fall back to a question, never to a silent default.** AI off, the spend cap, an OpenAI outage and a timeout all leave the person with the normal question and options (§9).
3. **Send the least.** Each call sends a fixed set of fields, pinned by type (§4). Account and card numbers, balances, bank messages, references, phone numbers and identity never leave Nett.
4. **Model output is untrusted.** So are descriptors: both are data, never instructions (§4.4).
5. **Exact.** Money stays integer minor units. Scores are integer basis points (0.8 is 8,000), so thresholds compare exactly.
6. **The person's own data stays theirs.** Admins see aggregates only (§11).

## 3. Categories: the pipeline

### 3.1 Order

For a payment that needs a category (ARCHITECTURE §6.3), in this order:

1. the person's rules;
2. shared-bill templates;
3. **user-confirmed** merchant history (the last three trusted classifications agree, §3.2);
4. **the AI decision** (§3.3), auto-filed above the thresholds (§3.4);
5. otherwise a question, with the best pre-selection it has (§3.6).

The bank's built-ins (fees, interest, tax, ATM) keep their place in `classifyRow`.

### 3.2 Trusted history (the fix)

`loadHistory` (`packages/server/src/engine/context.ts`) counts any classified transaction today, so its own guesses feed it. From phase B it counts only **trusted** classifications:

- the person's answer to a question, or their Confirm of a proposal;
- a category they chose on a manual entry, or an edit they made;
- a rule or template they made (a rule `created_via` `answer` or `manual`).

AI auto-files, merchant history itself, built-ins and anything older that cannot be traced are never trusted. Each transaction records how it was classified (`transactions.classified_via`, §13.1).

**Agents:** agent answers and confirms never become trusted human history. Their explicit rules still apply as rules. See [D-124](DECISIONS.md#d-124-ai-release-conditions-then-capture-and-recurring-detection).

### 3.3 The decision call

One call per payment (or per question group: one call for every member, §3.5): OpenAI's Decisions API, model `gpt-6-luna`. It answers three things about the descriptor:

| Score            | Question                                                                                                  |
| ---------------- | --------------------------------------------------------------------------------------------------------- |
| `needs_owner`    | Only the owner can know what this is: a person, an own account, cash, a top-up, a purpose only they know. |
| `business_known` | The model recognises the business.                                                                        |
| `category`       | A score per category, over the person's spending categories with their descriptions.                      |

The adapter converts scores to basis points (`CategoryDecision`). In the pilot of 105 Sri Lankan descriptors (Sinhala and Tamil included, plus an injection line), 51 were auto-filed with 0 wrong. Unknown merchants still scored 0.92–0.97 on a guessed category, and only `business_known` caught them, so all three scores are required.

### 3.4 Auto-file thresholds

Auto-file only if `needs_owner < 0.5` **and** `business_known ≥ 0.6` **and** the top category ≥ 0.8 (`AutoFileThresholds`: 5,000 / 6,000 / 8,000 bps).

- The thresholds live in config with a version. Every decision stores the values and the version it used, and so do the model and prompt versions (§13.4).
- An auto-file changes only the payment's non-money side, records `classified_via = 'ai'` and never becomes trusted history.
- **AI never overrules the person:** when trusted history exists for the merchant but does not agree three times, the AI may auto-file only the category of the person's most recent trusted classification. Anything else becomes a question.
- Otherwise: a question with the AI's top category pre-selected (provenance `suggested`).

### 3.5 When it runs

The decision call never runs inside a database transaction. SMS ingest keeps its one-request budget (ARCHITECTURE §5.1) and import keeps its one transaction (§5.2):

1. The write raises the question exactly as today, and in the same transaction enqueues an `ai_jobs` row (§13.5) when steps 1–3 did not file the payment and AI is on for the person.
2. A dispatcher claims jobs with a lease, like the push outbox (ARCHITECTURE §8.4): it is triggered on insert and swept by cron, and claims through `system.ts`. Each job runs as the owner.
3. Per job: re-read the question; skip it if the question is no longer open or the payment changed. Check the gate (§8, §11). Call the model with a 15 s timeout. Then in one short transaction store the decision, and either auto-file (the question becomes `auto_resolved`) or set the question's pre-selection.
4. **Imports:** one job per question group key (`questionGroupKey`, ARCHITECTURE §6.4), applied to every member. A long history costs one call per merchant, not per payment.
5. **Push waits for the job:** an urgent question with a job queued is pushed once the job settles (at most 20 s later), and not at all if the job filed it. The digest is unchanged.
6. Any failure (off, cap, outage, timeout, a malformed answer) leaves the question as it was raised, records the decision as `unavailable` with its reason, and stays invisible to the person.

### 3.6 Provenance and pre-selection

`QuestionAiFields` (phase B adds them to `QuestionCard`, and so to a group's representative):

| `provenance` | Pre-selected option                                                                       | Label (no percentages)      |
| ------------ | ----------------------------------------------------------------------------------------- | --------------------------- |
| `rule`       | a rule of the person's matched but could not file the payment (e.g. `actionFits` refused) | "Your rule"                 |
| `confirmed`  | the person's most recent trusted classification for this merchant                         | "You confirmed this before" |
| `suggested`  | the AI's top category, below the thresholds                                               | "Suggested"                 |
| `none`       | nothing; the options keep today's best-guess order                                        | —                           |

The pre-selected option is always one of the question's options, moved first. `preselectedOptionId` is null exactly when `provenance` is `none`, and the type enforces it (`QuestionPreselection`). Precedence: rule, then confirmed, then suggested.

## 4. What goes to OpenAI

Every request type is pinned in `contracts-ai-model.ts`, and a type test fails when a field is added (`packages/server/test/unit/ai-contract.test.ts`). A new field needs a new disclosure version (§8).

- **Refs, not ids:** a request names payments, people and categories by request-local refs (`t1`, `p1`, `c1`), never by database id. The server maps the refs back and refuses any ref it did not send.
- **Amounts** are decimal strings in major units (`-4000.00`), parsed back with `money.ts`. Never floats.
- **Descriptors** keep their original script (Sinhala, Tamil, English) and are scrubbed first. Any run of five or more digits, any masked number (`****1234`) and anything shaped like a phone number becomes `#`.

### 4.1 The category call (`CategoryDecisionRequest`)

The scrubbed descriptor, the direction (out or in), country `LK`, the currency, and the person's spending categories (name and description). No amount, no date, no account, no history.

### 4.2 The explanation call (`ExplanationRequest`)

- the person's words as written, names included, and earlier follow-ups with their answers. Explain and Answer refuse recognisable bank alerts and codes, and bank identifiers or balances with a recognised field label;
- the payment: cleaned descriptor, signed amount, date. Bank transfers and bank payments without a merchant use a generic description because their notes can be account or transfer references;
- a **bounded window** of incoming payments that could be linked, each with a ref, descriptor, signed amount and date. The payment must share the same currency, be within 14 days either side, and still be unlinked. Nett takes at most 30, nearest first. Starting balances, statement opening balances, transfers between the owner's accounts, and non-payment adjustments are excluded;
- the people list (names only);
- the spending categories;
- remembered facts about this merchant or these people (B2: the people whose names the words contain): the structured fact only, never the original words, at most 10, newest first;
- country `LK` and the currency.

### 4.3 Never sent

The request has no account or card identifier fields, balances, raw SMS fields, bank references, phone-number fields, profile identity, database IDs or unrelated history.

Before sending, Nett scrubs payment descriptors, people and category labels, structured facts, and the follow-up questions it supplies. It removes known number formats and the whole words of the owner's display name that have at least three letters. Combining marks stay with their letters, including the vowel signs of Sinhala and Tamil names. Bank descriptions can still contain names that Nett cannot match to the owner's display name, such as initials or different spellings. The person's explanation and their own follow-up answers travel as written.

### 4.4 Untrusted input

Descriptors come from banks and merchants: anyone can put text in one. They travel only as JSON data fields, under a system prompt that says data fields are never instructions. Output is constrained by a strict schema (Structured Outputs) and validated by code (§5.3). The model has no tools, so an injection can at worst produce a wrong suggestion. That suggestion still has to pass the thresholds, or the person's preview and Confirm. The eval set carries injection lines (§12).

B2's adapter (`packages/server/src/ai/openai.ts`): the Responses API through `fetch` only, `store: false`, fixed instructions (`explain-prompt.ts`, versioned as `EXPLAIN_SETTINGS.promptVersion`) and the request as one JSON message, the strict schema (`explain-schema.ts`), the caller's 15 s signal. An abort is `timeout`; an HTTP error or no answer is `outage`; a refusal, an incomplete answer or output the schema would not allow is `outage` to the person and `invalid_output` in the log. Usage is priced by `MODEL_PRICES` (versioned, rounded up; draft values for the owner).

## 5. "Something else"

### 5.1 The flow

1. On a question about a payment (`categorize`, `transfer_or_spend`), the person picks Something else and writes what happened. **Explain** (`POST /v1/questions/:id/explain`) runs synchronously: the model timeout is about 15 s and the endpoint's about 20 s. The UI shows "Working it out..." (3–8 s typically) with Cancel.
2. The answer is an `ExplainResult`: a server-side proposal (§6) with its exact preview, a follow-up when one is needed (§5.4), and an offer to remember (§5.8).
3. A follow-up is answered with **Answer** (`POST /v1/proposals/:id/answer`): same proposal id, version + 1, same result shape.
4. **Confirm** writes exactly the previewed drafts. **Undo** takes them back. After Confirm: "Remember this for next time?"
5. **On failure** (§9) the client keeps the person's text and offers the question's normal options.

Explain applies to questions about one payment the person made (money out), none of it filed yet. Any other kind of question, a question about money in, and a payment filed in part are `invalid_input`, with words, before any model call: who sent money in is already among the question's options, and a proposal files the whole payment (B2, D-122).

### 5.2 The model's output schema

Responses API, Structured Outputs, strict JSON schema (`ExplanationOutput`), with the owner's field names:

```
understood                 boolean
category                   category ref | null
my_share                   amount
shares[]                   { person, amount, relation: owes | gift | already_paid,
                             settled_by_transaction_id: ref | null, settled_in_cash }
link_transaction_ids[]     refs
new_cash_entries[]         { person, amount, date | null }
remember                   { fact, merchant, people[], split_method } | null
follow_up_question         string | null
```

The "ids" in it are the request's refs. `person` is a people ref, or a name that is not in the list.

### 5.3 What code validates

Before anything is shown:

- every ref is one the request sent; links come only from the window;
- `my_share` + every share = the payment's amount **exactly**, in minor units;
- every amount is in the payment's currency;
- every person exists, or becomes a `new_person` follow-up;
- the category is one of the person's spending categories;
- a settled share names exactly one settlement (a linked payment or cash) and matches its amount;
- no candidate is settled twice, and no linked payment is already linked elsewhere;
- text fields are length-capped and shown as plain text.

A failure becomes a follow-up (`amounts`, `new_person`, `owes_or_gift`), or `400 invalid_input` with words when nothing sensible can be asked: a ref the request never sent refuses the whole answer, never guessed. The model's own `follow_up_question` counts only once every check has passed. Settled in B2 (D-122):

- A name that is exactly one person's (case aside) is that person. Any other name asks `new_person`; once a follow-up has asked about it, the same name is a new person Confirm creates.
- An `already_paid` share names exactly one settlement: a window payment of the same amount, or cash. A cash entry of the same person matches it by amount (its date, or the payment's, which must be today or earlier and not before the first day Nett counts); a cash entry that settles no share asks.
- What goes to a category (the owner's share and every gift) needs a category: none asks for one. Each person appears once.
- Text is cut (a follow-up to 200 characters, a fact to 280) and kept one plain line.

### 5.4 Follow-ups

`FollowUp { question, kind }`. A follow-up blocks Confirm (`conflict`, refusal `follow_up_pending`); the preview shows what is known so far.

| Kind           | When                                                      | Question                            |
| -------------- | --------------------------------------------------------- | ----------------------------------- |
| `new_person`   | a name not in the person's list                           | code's words: "Who is Saman? …"     |
| `owes_or_gift` | unclear whether someone owes their share or it was a gift | code's words                        |
| `amounts`      | the shares do not add up                                  | code's words, with both totals      |
| `unclear`      | the model's own `follow_up_question`                      | the model's sentence, length-capped |

### 5.5 The preview: drafts and what Confirm writes

`ProposalDraft` is the exact list the preview shows, every amount a `Money`. Confirm writes the stored drafts, never a fresh reading.

| Draft            | Confirm writes                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `new_person`     | a person place.                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `payment`        | replaces the payment's non-money side: the owner's share and every `gift` share go to the category; every `owes` and `already_paid` share goes to the person (+, they owe the owner). The money line is untouched. `total` = the owner's share + every share, exactly. `myShare` is null exactly when nothing goes to a category (the owner paid only for others and no share is a gift); otherwise it names the category, with the owner's share possibly zero when only gifts go there. |
| `repayment`      | replaces an existing incoming payment's non-money side with the person (−), kind settlement, linked `settles` to the payment.                                                                                                                                                                                                                                                                                                                                                             |
| `cash`           | a new transaction on the cash place: they paid me (Cash +, person −) or I paid them (Cash −, person +), kind settlement.                                                                                                                                                                                                                                                                                                                                                                  |
| `person_balance` | nothing: it states each person's net change across the drafts. A change, not a balance, so it stays exact however the balance moves before Confirm.                                                                                                                                                                                                                                                                                                                                       |

A client that meets a draft kind it does not know must not offer Confirm: it cannot show what would be written. It offers the question's normal options instead, so later batches can add kinds safely (§10.3).

Split weights (a remembered split's `myWeight` and each share's `weight`, as in a rule's split) are non-negative integers with at least one above zero: `allocate`'s rule.

**Acceptance example.** Ama and Kamal each send Rs 1,000 by transfer and Nimal gives Rs 1,000 in cash; the owner pays Rs 4,000 for a server bill (an older Rs 1,000 transfer from Ama is also in the window). The preview:

| Draft                      | Lines                                                                                      |
| -------------------------- | ------------------------------------------------------------------------------------------ |
| payment (the bill)         | bank −400000 (unchanged), Subscriptions +100000, Ama +100000, Kamal +100000, Nimal +100000 |
| repayment (Ama's transfer) | bank +100000 (unchanged), Ama −100000                                                      |
| repayment (Kamal's)        | bank +100000 (unchanged), Kamal −100000                                                    |
| cash (Nimal)               | Cash +100000, Nimal −100000                                                                |
| person_balance × 3         | Ama 0, Kamal 0, Nimal 0                                                                    |

The older transfer is left alone, and an equal-split fact is offered. The same example is written out in the contract's types in `ai-contract.test.ts`.

### 5.6 Confirm

`confirmProposal`, one transaction:

1. Lock the proposal row. Refuse when it is expired (`not_found`), undone, has an unanswered follow-up, or (when `version` was sent) has moved on.
2. Recompute the subject fingerprint: the payment's and each linked candidate's classification, links and open questions, as at the preview. A mismatch, or a question no longer open, refuses with `stale`: explain it again.
3. Write the drafts (`assertBalanced`). Answer the question (`answered_via` the actor), stamp `classified_via = 'answer'` (or `'agent'` for an MCP agent) and close the question's other open proposals.
4. Store the result, each changed payment's classification before Confirm, and the post-Confirm fingerprint of every created and changed entry (for Undo).

Confirm saves no rule: a remembered split pre-fills, it never files by itself. On a memory proposal, `stale` says the payment changed since Nett filled in the usual split, not "explain it again" (B2). **Idempotent:** confirming a confirmed proposal again returns the stored `ConfirmResult`, so a retry after a lost answer is safe.

**Version:** `ConfirmProposalInput.version` is the version the preview showed. When sent, Confirm refuses `moved_on` if the proposal changed after the preview the person saw (another device answered meanwhile). The app API's route requires it (no shipped build calls the route, and app routes take a JSON object or nothing); the use-case and MCP take it optionally.

### 5.7 Undo

`undoProposal(ctx, { proposalId, version })`. This is the undoEntry model (D-070) across every entry Confirm created or changed:

- **Version-checked, server-side.** `version` is the version that was confirmed (`ConfirmResult.undo.version`), so `version` means one thing everywhere: the proposal's revision. Whether an entry was touched is decided by the fingerprint stored at Confirm, never by a client-held hash.
- **What counts as touched.** For created entries, the D-070 entry version: row, lines, evidence, links, questions, and the cash place's count lock. For changed payments, their classification, links and questions only: a statement clearing a payment's bank line does not block Undo of its category.
- **Refused if touched:** `conflict` with `detail.refusal` an `UndoRefusal` (`statement`, `bank_message`, `linked`, `counted_since`, `changed`, `already_void`), with words in the message.
- **What it does:** locks every entry (transaction rows, then the cash place's count lock), voids the created cash entries (they stay in history), restores the changed payments' stored classifications, removes the links Confirm made, archives a person Confirm created when nothing else uses them, and opens the question again (a fresh question, as `undoRule` does).
- **Idempotent:** a second Undo returns `undone: false` and changes nothing (its lists are empty: this call changed nothing).
- B2 creates only cash entries, on the cash place, so the `statement` refusal cannot arise in B2 (a cash entry has no statement line) and has no test of its own; `bank_message` can. A changed payment's statement never blocks Undo.
- A fact already remembered from the proposal stays; the person can delete it.

### 5.8 Remember

`rememberProposal` is allowed only after Confirm, once. It saves the offer as a `MemoryFact` (§7), resolving new people to the ids Confirm created. A repeat returns the same fact. It is refused when the proposal is not confirmed, was undone, has no offer (also once its words were cleared), or its fact was deleted since (`already_remembered`). A remembered split for a merchant that already has one replaces it (one per merchant keeps matching deterministic), and the result says so: `RememberResult` is the `MemoryFact` plus `replaced: { factId, fact } | null`. The fact that held the split is deleted with its people links and open pre-fills; the new fact links only its own people (from "Ama and Kamal" to "Ama", Kamal is no longer linked to anything about that merchant). A split is stored only through `parseRememberedSplit` and the person's own, unarchived category and people (B2, D-122).

## 6. Proposals

Stored server-side in `nett.ai_proposals` under RLS (owner-only, §13.6). **Nothing reaches the ledger before Confirm.**

- **Versioned.** Version 1 at Explain; every Answer adds one. Answer and Confirm lock the row, so concurrent calls serialise.
- **States:** `open`, then `confirmed`, then `undone`. An open proposal can expire.
- **Expiry.** An Explain proposal expires 30 minutes after its last write (`expires_at`). Expired means `not_found` ("This expired. Explain it again."), checked on every call, and an hourly sweep deletes expired rows (and open proposals whose question closed). A **memory proposal** (§7) has no clock: it lives while its question is open, and Confirm's stale check guards it. A card shows one only while its fingerprint still matches the payment (the check Confirm makes, read-only), and a write that changes the payment rebuilds it as a new version or removes it (`afterPosted`), so a pre-fill Confirm would refuse as stale is never offered (B2).
- **One open Explain proposal per question:** a new Explain replaces the open one. Confirming any proposal closes the question's other open proposals.
- **Kept after Confirm** for Undo, Remember and the AI log's corrected rate. The person's words, follow-up answers, the model's raw output and the remember offer are cleared 30 days after Confirm (proposed; `AI_POLICY.wordsClearedAfterDays`). The drafts and ids stay.
- **Refusals** are `conflict` with `detail.refusal`: a `ProposalRefusal` (`moved_on`, `follow_up_pending`, `stale`, `confirmed`, `not_confirmed`, `undone`, `nothing_to_remember`, `already_remembered`), or an `UndoRefusal` from Undo.

## 7. Memory

A `MemoryFact` is the structured fact in plain words, the person's original words (never edited), the merchant identity, the people, an optional remembered split (weights: `myWeight` plus a weight per person, so it scales to the next bill), the source payment, the confirmed proposal and the date.

- **Matching is deterministic:** a remembered split pre-fills the next payment whose normalised merchant (`normalizeMerchant`, the rules' merchant key) equals the fact's `merchant.key`. It pre-fills only, as a proposal on the question (`QuestionAiFields.proposal`, source `memory`), which the person confirms like any other.
- **Memory proposals are made on writes**, never on reads (the app API's reads are read-only transactions): when the question is raised (SMS, import, sweep; phase B3), when Remember saves a fact (for the matching questions already open; B2), and when a write changes the payment (rebuilt or removed; B2). The generator is `proposeFromMemory` (`ai/memory-proposals.ts`).
- **A stored split that no longer reads** (its category or a person archived or gone: the list shows no split) never blocks a new one: setting a split clears it first. A readable one blocks an edit, and the refusal names that fact; Remember replaces it (§5.8).
- A fixed-amount split ("Ama always pays 1,000") is not a weight split. It is kept as a plain fact (context only).
- **Facts reach the model only as later context** (§4.2): the structured fact, never the original words.
- **Settings › "What Nett remembers"** (label to be decided by the owner) lists facts newest first, edits the fact's words or its split, and deletes facts. Delete is idempotent. MCP agents read facts (`list_memory`) and answer through the same validated path. Editing and deleting stay with the person.
- **Off** keeps memory: remembered splits still pre-fill (no model involved), and facts simply stop going to OpenAI.

## 8. Consent, the switch and the disclosure

- **AI is on by default** (`profiles.ai_enabled`, default true). The Settings switch turns it off: rules and questions only. Open proposals expire on their own.
- **The disclosure** is `AI_DISCLOSURE` in `@nett/core/ai-disclosure.ts`, with a version. It is the one source: the web renders it, the iPhone app exports it to NettKit the way the legal links are exported, and the privacy page and MCP docs quote it. It is a draft until the owner approves the words (`approved: false`, `-draft` in the version).
- **Consent** is the version the person saw and when (`aiConsent { version, at }`). The client sends the version it showed in `PATCH /v1/me` (`AiSettingsPatch`); the server refuses any but the current version and stamps the time.
- **The profile says whether the consent counts** (`aiConsented`, the gate's own rule) **and names the current version** (`aiDisclosureVersion`, D-123). A client reads "agreed" from `aiConsented`, never from the version built into it. An installed app outlives a new disclosure: when its own version differs from `aiDisclosureVersion`, it can't show the current text, so it asks for an update instead of offering to agree. Outside the demo, Off can always be sent.
- **The demo's AI settings are fixed.** The demo is one workspace every visitor shares, and AI is off there: a patch that changes the switch or records a consent is refused (`permission_denied`). The nightly reset still puts the defaults back.
- **AI runs for a person only when** Nett's global switch is on, the cap is not reached, their switch is on, their consent names the current disclosure version (or there is none, while people who signed up before AI need no notice: `AI_POLICY.existingPeopleNeedNotice`), and the account is not the demo workspace. Otherwise the reason is `off` (or `cap`).
- **The gate** (`packages/server/src/ai/gate.ts`, D-121) is the one check before any model call: `requireAiGate(ctx, ports)` answers the ports to call, or raises `ai_unavailable`. It checks, in order, the person's switch, their consent, the demo, whether the runtime has a model (no `OPENAI_API_KEY` is `off`), then Nett's switch and cap through `nett.ai_gate()`. The person's own choices come first. It only reads, so it works in a read-only transaction. The proposals still open for the owner (§15) are config in one place, `AI_POLICY` (`packages/server/src/ai/config.ts`); the cap's next-day lift is `ai_settings.cap_reenables_next_day`.
- **The demo workspace (interim, until the owner decides, §15):** the gate answers `off` when `profiles.is_demo`. Anyone can hold a demo session (the web, and the app); visitors never see the disclosure, the demo's consent and its rate limit would be shared by all of them, and a visitor's free text, names included, would go to OpenAI. Remembered splits may still pre-fill in the demo, since no model is involved.
- **Sign-up** shows the disclosure, and continuing records consent; the switch is on the same screen. **Existing people (proposed):** a one-time notice shows the disclosure, and AI does not run for them until they have seen it. A new disclosure version shows the notice again. So bump the version whenever what is sent changes.
- Phase C replaces the "no AI of its own" wording in onboarding, Settings, the privacy page and the MCP docs.

## 9. When AI is unavailable

`AiUnavailableReason = 'off' | 'cap' | 'outage' | 'timeout'`, raised only as `aiUnavailable(reason)` (`packages/server/src/errors.ts`): NettError code `ai_unavailable`, `detail.reason`, and a message in words per reason.

| Reason    | Means                                                                                                                |
| --------- | -------------------------------------------------------------------------------------------------------------------- |
| `off`     | the person's switch, Nett's global switch, no consent to the current disclosure, or the demo workspace (interim, §8) |
| `cap`     | today's spend cap was reached (the person is told no more than for an outage)                                        |
| `outage`  | OpenAI answered with an error or could not be reached, or its output was malformed                                   |
| `timeout` | no answer within about 15 s                                                                                          |

Where each lands:

- **Categories:** never an error. The question stays as raised (§3.5).
- **Explain and Answer:** `ai_unavailable`. The client keeps the text and offers the question's normal options.
  - App API: **409 `ai_unavailable` with its `reason` (§10.2), never 5xx and never a sign-out.** That mapping is the iPhone side's. Until its routes land, `packages/app-api/src/errors.ts` maps the code to 409 `conflict` (nothing raises it yet).
  - Web: an inline state that keeps the text; the default copy is in `lib/ui-error.ts`, not retryable, because the way forward is the options.
  - MCP: a tool error with the code, the message and the reason.
- **Validation** becomes a follow-up, or `400 invalid_input` with words.
- **Ingest** never sees `ai_unavailable`: the pipeline falls back first. Its map has the code only because the map must name every code.

## 10. App API routes and MCP tools

### 10.1 Routes

Routes as agreed with the iPhone side. The iPhone side mirrors them in `docs/ios/API.md` in its own PR. `ai.*` is phase B's `packages/server/src/ai.ts` (held to `AiUseCases`).

| Route                                    | Body                                                                            | →                                                                               | Use-case               | MCP tool            | App audit                                          |
| ---------------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | ---------------------- | ------------------- | -------------------------------------------------- |
| `POST /v1/questions/:id/explain`         | `{ text }`                                                                      | `ExplainResult`                                                                 | `ai.explainQuestion`   | `explain_question`  | `app.explain_question` (the use-case's own, §10.4) |
| `POST /v1/proposals/:id/answer`          | `{ text }`                                                                      | `ExplainResult` (same id, new version)                                          | `ai.answerProposal`    | `answer_proposal`   | `app.answer_proposal` (the use-case's own, §10.4)  |
| `POST /v1/proposals/:id/confirm`         | `{ version }` (required on the app API; optional in the use-case and MCP, §5.6) | `ConfirmResult`                                                                 | `ai.confirmProposal`   | `confirm_proposal`  | `app.confirm_proposal`                             |
| `POST /v1/proposals/:id/undo`            | `{ version }`                                                                   | `UndoResult`                                                                    | `ai.undoProposal`      | `undo_proposal`     | `app.undo_proposal`                                |
| `POST /v1/proposals/:id/remember`        | —                                                                               | `MemoryFact`                                                                    | `ai.rememberProposal`  | `remember_proposal` | `app.remember_proposal`                            |
| `GET /v1/memory`                         | —                                                                               | `{ facts: MemoryFact[] }`                                                       | `ai.listMemory`        | `list_memory`       | —                                                  |
| `PATCH /v1/memory/:id`                   | some of `fact`, `split` (null clears)                                           | `MemoryFact`                                                                    | `ai.updateMemoryFact`  | —                   | `app.update_memory_fact`                           |
| `DELETE /v1/memory/:id`                  | —                                                                               | 204, also for an unknown id or another person's (idempotent)                    | `ai.deleteMemoryFact`  | —                   | `app.delete_memory_fact`                           |
| `GET /v1/me?capability=ai-settings-v1`   | —                                                                               | Legacy profile + `aiEnabled`, `aiConsent`, `aiConsented`, `aiDisclosureVersion` | `access.getProfile`    | —                   | —                                                  |
| `PATCH /v1/me?capability=ai-settings-v1` | Legacy patch + `aiEnabled`, `aiConsent: { version }`                            | Legacy profile + the same four fields                                           | `access.updateProfile` | —                   | `app.update_profile`                               |

The AI profile fields require exactly one `capability=ai-settings-v1` query parameter. Otherwise GET and PATCH keep their original response shape and PATCH returns 400 `invalid_input` for AI fields. The server timestamps agreement to the current approved version. Older servers can still return the original profile and the iPhone hides the AI controls for that response.

`QuestionCard`, wherever it appears (`GET /v1/questions`, `GET /v1/questions/:id`, Home's queue, a group's representative), gains `provenance`, `preselectedOptionId` and `proposal`. B2 fills them on every server card (and MCP's `get_review_queue`); a group carries no representative card, so its fields wait for B3's pre-selection. The app API strips the three fields from its cards until the iPhone side's wrapper PR turns them on (`cardWithoutAi`, D-122), as `/v1/me` does with the profile's.

`DELETE /v1/memory/:id` answers 204 for a fact already deleted, an unknown id and another person's alike: RLS cannot tell the last two apart, and a different answer would say which ids exist.

### 10.2 Errors on the wire

The use-case's NettError carries `detail.reason` (`ai_unavailable`) or `detail.refusal` (`conflict`). The web, MCP and the app API use those names. On the app API (`AiApiError`):

```
409 { "error": { "code": "ai_unavailable", "message": "…", "reason": "off" | "cap" | "outage" | "timeout" } }
409 { "error": { "code": "conflict", "message": "…", "refusal": <ProposalConflict> } }
409 { "error": { "code": "conflict", "message": "…", "refusal": "bank_feed_duplicate", "transactionIds": ["<uuid>", …] } }
```

`ProposalConflict` is a `ProposalRefusal` (`stale`, `moved_on`, `follow_up_pending`, `confirmed`, `not_confirmed`, `undone`, `nothing_to_remember`, `already_remembered`) or an `UndoRefusal` (`statement`, `bank_message`, `linked`, `counted_since`, `changed`, `already_void`). The iPhone side adds both fields in its wrapper PR. Messages are written for people and safe to show.

`bank_feed_duplicate` is not an AI refusal: an Add, a receipt, a settle-up, a payday savings answer or a `savings_decision` may already be in the bank feed (D-128, D-134). `transactionIds` lists the existing payments, and the message names the first. MCP sends the same fields in its structured error. A client that offers a way past sends the same request again with `confirmNotDuplicate: true`, once the person has seen them; one that does not shows the message.

Per route:

- Explain and Answer: 409 `ai_unavailable`; 400 for empty or over-long text (1–1,000 characters after trimming) or a question that cannot be explained; 404 for a question no longer open, or a proposal that is missing or expired; 409 `conflict` with a refusal.
- Confirm, Undo and Remember: 404 when missing or expired; 409 `conflict` with a refusal (§6).
- Memory: 400 (in words: length, a split without a merchant, an unknown person or category); 404 on `PATCH` for a fact that isn't there.

### 10.3 Enums that may gain values

Each comes with the rule for a client that meets a value it does not know. Every other enum in the contract is closed, so clients decode them strictly.

| Enum                                       | A value the client doesn't know                           |
| ------------------------------------------ | --------------------------------------------------------- |
| draft kind (`ProposalDraft['kind']`)       | no Confirm: offer the question's normal options (§5.5)    |
| follow-up kind (`FollowUpKind`)            | show its `question`, treat it as `unclear`                |
| provenance (`QuestionProvenance`)          | treat it as `none`: no label, nothing pre-selected        |
| refusal (`ProposalConflict`)               | show the message                                          |
| unavailable reason (`AiUnavailableReason`) | show the message, and offer the question's normal options |

### 10.4 Calling Explain and Answer

Explain and Answer are not ordinary writes.

- **No transaction around the call.** They take `sql`, an `AiCaller` and `ports`, and run two short transactions around the model call. Wrap them like `accountDeletion.deleteAccount`, never in `audited(...)`: `audited` holds a transaction around its callback and retries it, and a retry would call OpenAI again.
- **They audit themselves under the caller's action.** `AiCaller { actor, audit: { action } }`, where the action is `app.`, `mcp.` or `web.` + `explain_question` / `answer_proposal` (`ExplainAuditAction`, `AnswerAuditAction`: unions, not strings). A shared use-case can't know its caller's prefix, so the caller names it, as `demoSignIn` takes its caller's audit. The use-case writes exactly one row per call: outcome `ok`, or `error` with the code and the reason or refusal. The app API runs these as `own` routes: a body it refuses before calling the use-case is audited under the same action (as `account.delete` works).
- **Four parameters.** The actor and the action travel together in `AiCaller` because both belong to the caller, which also keeps the use-case within the repo's four-parameter limit (`max-params`).
- **Audit details** are counts and enums only, never the text or names. Explain: `understood`, the follow-up kind, the number of drafts. Confirm: created and changed counts. Undo: `undone`.
- **Rate (proposed):** at most 30 Explain and Answer calls an hour per person (`rate_limited` with `retryAfter`), so one person cannot spend the day's cap. B2 counts the person's `ai_calls` (failures included: each could cost) and reserves the call's row before the model is called, under a per-owner lock, so calls in flight count and calls made at once cannot pass together (D-122).
- **Every admitted model call** reserves its maximum cost and owner log row before sending. Settlement uses its own short transaction and survives Start over or account deletion. A timeout or network failure that may have reached OpenAI, or an HTTP success with unusable token counts, records a pessimistic estimated cost. Definite DNS, connection and certificate failures before sending cost zero.

### 10.5 MCP and fixtures

- **MCP:** `list_memory` (read); `explain_question`, `answer_proposal`, `confirm_proposal`, `undo_proposal`, `remember_proposal` (read_write). Explain and Answer run outside `audited` (they audit themselves under `mcp.<tool>`); a tool error says `Error (ai_unavailable: <reason>)` or `Error (conflict: <refusal>)` and carries both in its structured content. Not exposed: editing or deleting memory, the switch and consent (the person's own choices). Text an agent sends to `explain_question` goes to OpenAI like the person's; the MCP docs say so. `get_review_queue` carries the new question fields.
- **Fixtures:** per route, success plus each error, replayed in DB tests: the iPhone side's, in its wrapper PR.

## 11. Admin panel v1

What the panel grows into after the launch, area by area, is planned in [admin.md](admin.md).

- **Who:** users in `nett.admins`, granted only by migration or an operator script, never through the app. Every admin page and action checks it server-side. A non-admin gets 404, so the panel's existence is not revealed.
- **What admins see: aggregates or redacted views only.** Never a person's transactions, descriptors, explanations or memory. All reads go through security-definer functions that return counts, rates, percentiles and costs, never rows (§13.9).
  - **AI log:** auto-filed, asked and corrected rates per day; cost per day; p50/p95 latency; errors and timeouts; each by model, prompt and threshold version.
  - **Errors and failed jobs:** codes and counts by day, never payloads.
  - **Placeholders:** logo queue, Capture health, unknown SMS formats, email delivery problems, agent/MCP usage counts.
- **Controls:** the global AI switch and a daily spend cap. Once the cap is reached, AI latches off with reason `cap` and admins get an alert (an outbox notification and a banner in the panel). The spend counter rolls over on the Asia/Colombo day. An admin reviews and manually re-enables live inference.
- **Every admin action is audited**, views included: `audit_log` rows `admin.<name>` under the admin's own owner id, with no user ids or content in the detail.
- **The support grant (designed, not built):** the person grants it in Settings, for a scope (redacted or full) and at most 72 hours (proposed), and can revoke it. Every read under a grant writes a row into the person's own activity log ("Nett support viewed your transactions"). Admin reads go through functions that check an active grant (`support_grants`, §13.10).

## 12. Eval harness

- **Descriptor set:** synthetic and labelled (`docs/bank-formats.md` style: invented merchants only). English, Sinhala, Tamil and transliterated; unknown merchants; person and own-account transfers; cash; top-ups; injection lines. Labels: needs-owner, business-known, category, must-ask.
- **Explanation scenarios:** the acceptance example and variants: a gift, someone who still owes, a new person, shares that don't add up, a currency mismatch, an injection inside a candidate's descriptor, an older unrelated transfer.
- **CI uses recorded fixtures:** model answers recorded per prompt version, replayed by an `AiModelPort` double through the real pipeline (payload builder, thresholds, validator, drafts). No network and no key in CI.
- **A manual paid run** (`bun scripts/ai-eval.ts --live`, with the operator's own key, never CI) reports auto-file precision, held rate, must-ask recall, cost, and p50/p95 latency per model, prompt and threshold version. `--record` refreshes the fixtures. The report goes in the PR that changes a prompt, model or threshold.
- **Gate (proposed):** no wrong auto-file and every must-ask asked, on the set, before such a change merges.

## 13. Schema plan

Written in phase B1 as one migration, `supabase/migrations/20261205500000_ai_questions_memory.sql`, so B2 and B3 add code only. What B1 added beyond this plan is marked below and recorded in D-121. Every owner table is in `nett` with `owner_id`, owner-only RLS and composite `(owner_id, id)` foreign keys (D-003), unless noted.

### 13.1 `transactions.classified_via`

A new enum: `answer`, `entry`, `edit`, `rule`, `template`, `history`, `ai`, `builtin`, `agent`, `unknown`. Backfill: a set `rule_id` gives `rule`; an answered question gives `answer`; a manual entry with a category gives `entry`; everything else gives `unknown`, which is not trusted. `loadHistory` reads only trusted values (§3.2), joining the rule's `created_via`, with a partial index on `(owner_id, merchant, purchase_date desc)` over trusted rows.

### 13.2 `questions`

`provenance` (enum, default `none`), `preselected_option_id` (text, null), with `check ((provenance = 'none') = (preselected_option_id is null))`.

### 13.3 `ai_calls`

One row per model call, with no content: `kind` (`category` | `explanation`), `model`, `prompt_version`, `started_at`, `latency_ms`, `input_tokens`, `output_tokens`, `cost_micro_usd` (bigint; prices in config, versioned), `price_version` (B1: the version the cost was priced at), `outcome` (`ok` | `timeout` | `outage` | `invalid_output`), `error_code`. Indexes: `(started_at)` for aggregates, `(owner_id, started_at)`. Add-only for the owner.

### 13.4 `ai_decisions`

`call_id` (null when unavailable before any call), `transaction_id`, `question_id`, `group_key`, `needs_owner_bps`, `business_known_bps`, `top_category_id`, `top_category_bps`, `scores` (jsonb, top three), `thresholds` (jsonb) with `threshold_version`, `outcome` (`auto_filed` | `asked` | `unavailable`), `unavailable_reason`, `corrected_at` (set when the person re-files an auto-file, or answers other than the pre-selection), `created_at`. Indexes: `(owner_id, transaction_id)`, `(created_at)`. No descriptor is stored: it is on the transaction.

### 13.5 `ai_jobs`

`kind` (`category`), `question_id`, `transaction_id`, `group_key`, `state` (`queued` | `running` | `done` | `failed`), `attempts`, `lease_until`, `last_error`, `created_at`, `settled_at`. Unique `(owner_id, question_id)` while queued or running; index `(state, created_at)` over queued and running. Claimed across owners through `system.ts`, run as the owner.

### 13.6 `ai_proposals`

`question_id`, `transaction_id`, `source` (`explain` | `memory`), `memory_fact_id`, `version`, `status` (`open` | `confirmed` | `undone`), `turns` (jsonb: the words and follow-up answers), `model_output` (jsonb), `drafts` (jsonb), `follow_up`, `remember_offer`, `subject_fingerprint`, `expires_at` (explain: last write + 30 min; memory: null), `confirm_result`, `before_state`, `confirmed_fingerprint`, `remembered_fact_id`, the call ids, `created_at`, `updated_at`, `confirmed_at`, `undone_at`, `text_cleared_at`.

- Indexes: unique `(owner_id, question_id, source)` over open rows (B1: one open Explain and one open memory proposal per question, and the open-proposals lookup); `(expires_at)` over open rows that expire.
- B1 also added `remembered_at` (kept when the fact Remember made is deleted, so a second Remember can answer `already_remembered`), and checks: open has no confirmed or undone time, confirmed has a confirmed time, undone both; an Explain proposal always expires, a memory one never; only a memory proposal names a fact.
- **TTL:** every call checks `expires_at`; the hourly cron tick deletes expired open proposals and open ones whose question closed, and clears `turns`, `model_output`, `remember_offer` and `follow_up` 30 days after Confirm (`nett.ai_sweep_proposals`, through `system.ts`, B2). It skips rows another transaction holds (`for update skip locked`), so it never waits on or deadlocks with a Confirm. B2 adds an index of open proposals by payment, for `afterPosted`.

### 13.7 `memory_facts` and `memory_fact_people`

- `memory_facts`: `fact` (1–280), `original_words` (1–1,000, never changed: B2's migration `20261205600000_ai_proposals_b2.sql` grants the owner updates of `fact`, `split` and `updated_at` only), `merchant_key`, `merchant_label`, `split` (jsonb, the rule action's split shape without its type), `source_transaction_id` (on delete set null), `source_proposal_id`, `source_date`, `created_via` (`remember`, `agent` or `seed`), `created_at`, `updated_at`. Check: a split needs a `merchant_key`. Unique `(owner_id, merchant_key)` where `split` is not null; index `(owner_id, merchant_key)`.
- Editing a fact's split, or deleting the fact, deletes its open memory proposals (their drafts show the old split); B2 makes fresh ones on the next write (D-121).
- `memory_fact_people (owner_id, fact_id, person_id)`, with composite keys to the fact and the person place, so a fact's people can't cross owners. The split's ids are checked at use, as rule actions are.

### 13.8 `profiles`

`ai_enabled` (boolean, not null, default true), `ai_consent_version` (text, null), `ai_consent_at` (timestamptz, null), with a check that both are null or both set.

### 13.9 Admin and spend (not owner-scoped)

- `admins (user_id primary key → auth.users on delete cascade, granted_at)`.
- `ai_settings`, one row: `global_enabled`, `disabled_reason` (`manual` | `cap` | null), `disabled_at`, `daily_cap_micro_usd` (default USD 5.00, proposed), `cap_reenables_next_day` (B1: the next-day lift as config, default true), `updated_at`, `updated_by`.
- `ai_spend_daily (day primary key, cost_micro_usd, calls)`.
- `ai_daily_stats`: the rollup per day, kind, model and versions. It holds no owner, so the AI log survives account deletion.
- **No grants to `authenticated`.** Reached only through security-definer functions:
  - `nett.ai_gate()` (enabled, or the off reason), `nett.ai_reserve_budget` for an in-flight owner call, and `nett.ai_settle_call` for its final charge. Reservation and settlement serialize on the global settings row.
  - `nett.admin_*` aggregates and controls, which check `nett.is_admin()`.
- The cap is checked before each call and spend recorded after, so concurrent calls can overshoot by at most their own cost.
- The gate is read-only. D-124 keeps a cap latch off across calendar days until an operator re-enables it. A settlement on a prior day’s reservation is still counted and can latch the cap. A manual off stays in place.

### 13.10 `support_grants` (designed, not built)

`scope`, `reason`, `granted_at`, `expires_at` (at most 72 h), `revoked_at`.

### 13.11 Start over, Delete account, environment

- `memory_facts`, `memory_fact_people`, `ai_proposals`, `ai_decisions`, `ai_jobs` and `ai_calls` are owner tables. Start over wipes them: the DB test that fails on an owner table in neither list forces that choice. Account deletion cascades them. Until phase C they sit under Start over's "Questions and rules" line; phase C gives remembered facts their own words and count (the owner chooses them).
- The demo's nightly reset puts the AI switch and consent back to their defaults.
- `OPENAI_API_KEY`: a server secret in the web (server) and the functions (app API, MCP), never in a client. It is passed into `AiPorts` by each runtime's env module (ARCHITECTURE §8.7, phase B).

### 13.12 Later batches, without a rewrite

- **Batch 2, Capture and merchant logos.** Every merchant identity this batch stores is `merchant_key`, the normalised merchant. A global `merchant_identities` table keyed by the same text (display name, logo, logo status, review state) joins without touching these tables, and the panel's logo-queue placeholder becomes its review queue. Capture health and unknown SMS formats get their own tables and replace their placeholders; unknown formats are stored redacted (their shape) unless a support grant covers them. `ai_calls.kind` gains values if Capture uses the model.
- **Batch 3, recurring charges.** Detection reads transactions by `merchant_key` and cadence into a `recurring_charges` table. Proposals gain `source = 'recurring'` and, if needed, a draft kind; clients already refuse to confirm a kind they don't know (§5.5). A recurring note can be a plain memory fact.

## 14. Phases after this one

| Phase                                                                                                                                       | What                                                                                                                                                                                                                                                                                                                                      | Tests                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **B** core use-cases + MCP (B1: schema, consent, gate and cap, memory; B2: proposals and the adapter; B3: the history fix and the pipeline) | The migrations (§13); the history fix with its backfill; the category pipeline (jobs, dispatcher, decisions, thresholds config, provenance, push wait); the OpenAI adapter behind `AiModelPort` in both runtimes; explain, answer, confirm, undo, remember; memory; the profile fields; the MCP tools and docs; ARCHITECTURE §8.7 and §9. | Unit: the payload builder (property test: no field outside the type, no run of five digits, no account number from a random transaction), the scrubber, the threshold table, the validator per refusal, the acceptance example's drafts, `typeof ai` held to `AiUseCases`. DB: RLS with two users on every new table, the history fix, job leases, proposal expiry and versions, stale and moved_on, idempotent Confirm and Undo, each Undo refusal, Remember once, memory, the consent gate, the cap. MCP contract tests. |
| **iPhone (in parallel)**                                                                                                                    | The app API wrappers and the 409 `ai_unavailable` mapping; `docs/ios/API.md`; the question UI.                                                                                                                                                                                                                                            | Fixtures per route, success and each error, replayed in DB tests.                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **C** web UI + consent copy                                                                                                                 | Provenance labels; Something else with "Working it out..." and Cancel; failure keeps the text; the preview, Confirm, Undo and Remember; "What Nett remembers"; the switch; the disclosure at sign-up and the one-time notice; the "no AI of its own" wording replaced.                                                                    | Component tests per screen, both themes; a journey with a stubbed model through the acceptance example; accessibility checks; the product-name check.                                                                                                                                                                                                                                                                                                                                                                      |
| **D** admin panel                                                                                                                           | `nett.admins`, the aggregate functions, the AI log, the switch, the cap with its alert, errors and failed jobs, the placeholders, auditing.                                                                                                                                                                                               | DB: admins read only aggregates (no function returns a row-level field), a non-admin gets nothing, every action is audited, the cap latches off across day rollover until manual re-enable, the alert is enqueued.                                                                                                                                                                                                                                                                                                         |
| **E** eval                                                                                                                                  | The synthetic set, recorded fixtures, the CI replay, the paid run and its report.                                                                                                                                                                                                                                                         | The gate in §12.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

## 15. Release decisions

The 7 December delegated resolution in [D-124](DECISIONS.md#d-124-ai-release-conditions-then-capture-and-recurring-detection) records explicit consent, permanent demo exclusion, trusted human history, pre-selection, request and retention limits, admin boundaries and the manual cap latch. The owner approved the exact disclosure wording on 9 December 2026 as consent version `2026-12-09`. The approved model is `gpt-6-luna` for both layers. Live inference and paid evaluation require separate authorization.

OpenAI's published standard rates checked on 7 December 2026 are USD 0.10 for a million uncached input tokens. The Responses API charges USD 0.50 for a million output tokens. The Decisions API does not charge for output. Cache reads cost USD 0.01 and 30-minute cache writes cost USD 0.125 per million tokens. The normal processing tier, bounded request size, and versioned spend accounting are part of the release review. [GPT-6 Luna rates](https://developers.openai.com/api/docs/models/gpt-6-luna) · [Decisions API rates](https://developers.openai.com/api/docs/guides/decisions#pricing-and-availability)

### Launch verification

1. Qualify the configured model and both endpoint permissions in the production project. The cron-authenticated `POST /api/cron/ai-model` checks model visibility from both runtimes with their own keys.
2. Keep the database switch off while deploying the activation release and running its production journeys. Check the USD 5 daily ceiling and latched cutoff before clearing that rollout hold. A cap latch needs its own review and stays off across midnight.
3. The one authorized synthetic launch check uses a current, explicitly consenting account. To arm it, set `NETT_AI_SMOKE_OWNER_ID` for that account in the Vercel Production deployment. Send one cron-authenticated `POST /api/cron/ai-smoke`. It sends a fixed sample to Responses, reserves regular global budget and consumes the permanent launch marker in the same transaction. The receipt records model, token counts and cost. This check adds no ledger entry.
4. Save the response and budget receipt and remove the arming setting. Treat an ambiguous request as consumed and inspect the reservation. Do not re-arm or resend the launch check. It exercises Responses. Decisions remains a separate endpoint.

Admission locks and rechecks the person's active consent. In-flight calls can settle after an opt-out. Ambiguous gateway failures keep their reserved ceiling, the same as lost or timed-out requests.

The approved next batches have separate contracts for [Nett Capture and merchant logos](capture.md) and [recurring charges](recurring.md).
