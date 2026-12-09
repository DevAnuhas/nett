/**
 * What an agent reads about Nett and each tool. Written so an agent with no other docs can use
 * every tool correctly: what it returns, units, when to use it, an example.
 */
import { AI_DISCLOSURE } from '@nett/core/ai-disclosure.ts';
import type { ToolName } from './schemas.ts';

export const SERVER_INSTRUCTIONS = `Nett is the user's exact personal-finance ledger (Sri Lankan banks first). It combines bank SMS alerts (fast, estimated) with bank statement exports (slow, the truth) in a double-entry ledger that is exact to the cent.

Conventions
- Money is integer minor units plus an ISO currency: {"minor":125000,"currency":"LKR"} is Rs 1,250.00. Never send decimals. Every Money in a result also carries "formatted" (e.g. "Rs 1,250.00"): quote that to the user instead of doing arithmetic.
- Signed amounts: negative = money out of the place, positive = money in. Credit card balances are negative when money is owed.
- Dates are YYYY-MM-DD in the user's time zone; instants are ISO 8601.
- "estimated" = from an SMS, a receipt or a manual entry, not yet on a bank statement. "confirmed" = matched to a statement row. "Verified to the cent up to <date>" = the last reconciled statement.
- Ids come from other tools (get_balances lists accounts, categories, income sources and people). Never invent ids.

Typical flows
- "How am I doing?": get_safe_to_spend, get_balances, get_spending.
- Clear the queue: get_review_queue. Answer its groups first, each with one resolve_group (one answer files every payment in the group and saves a rule), then the singles with resolve_question, as the user decides (or as the evidence settles beyond doubt). Saved answers become rules, so the same question does not return; undo_rule reverts one.
- A receipt photo: read it yourself, then attach_receipt with the extracted fields.
- A statement file from the user: import_statement; if it is "held", explain heldReason.message.
- An MMF price is stale (get_holdings priceStale): find today's unit price, send it with set_plan section holding_price.
- What the user asked Nett to remember (a usual split with someone, what a merchant is): list_memory. Read it for context; changing or deleting a fact stays with the user, in Nett.
${AI_DISCLOSURE.approved ? '- "Something else": if AI is available and the user tells you what happened, use explain_question with their words. Send the displayed version with answer_proposal, show the exact preview, and use confirm_proposal only with the user’s agreement. undo_proposal takes it back. remember_proposal keeps the split when the user asks. Explain and Answer send those words to OpenAI (see explain_question).' : '- "Something else": the AI explanation tools are disabled while the disclosure is under review. Use the listed question options.'}

Write tools need a read+write token. With a read-only token they fail with "permission denied": tell the user to create a read+write token in Nett (Settings, Agents) if they want you to make changes.`;

/**
 * How a write on a bank or card account gets past a likely bank feed duplicate (D-128, D-134): the
 * same words for add_transaction, attach_receipt and settle_person.
 */
const FEED_DUPLICATE = `A bank/card entry that may already be in the bank feed is refused as a conflict whose error carries refusal "bank_feed_duplicate" and transactionIds (the existing payments; the message names the first). Show the user those payments; only if they confirm this is a different payment, send the same entry again with confirmNotDuplicate: true.`;

export interface ToolText {
  title: string;
  description: string;
}

export const TOOL_TEXT: Record<ToolName, ToolText> = {
  preview_bank_feed: {
    title: 'Preview bank feed',
    description:
      'Returns a read-only proposal for up to 40 normalized observations on one Nett account, using signed integer minor units and an inclusive requested booking window of at most 31 days. Use distinct opaque occurrence IDs. Supply an eventId only from a versioned normalizer that gives the same movement the same opaque UUID in every capture, and never change a normalizer in place: a new eventId for a known movement posts it again. Rows that share a bank reference each need their own eventId. Review every action and hold reason. A stable booked event with no possible match in the ledger can post a missing estimated movement. A possible match, including two same-day rows that sum to an existing payment, holds. Leave unknown booking dates absent and supply an actual purchase or effective date. Coverage and the optional anchor do not verify balances. Use the same read+write grant for preview and apply.',
  },
  apply_bank_feed: {
    title: 'Apply bank feed',
    description:
      'Returns a durable receipt for the exact reviewed batch and previewFingerprint. Use the same read+write grant that previewed it. Safe links preserve existing facts. A create action posts an unverified movement and returns its transaction ID. Held rows add no movement. The statement checkpoint does not advance. An uncertain response requires get_bank_feed_status with the same batchId. Exact replay is safe. A stale proposal or changed capture requires fresh review.',
  },
  get_bank_feed_status: {
    title: 'Check bank feed status',
    description:
      'Returns the committed receipt for an owner-scoped batchId or not_recorded. Check this after a lost apply response. not_recorded can also mean an apply is still in flight. Keep the same batchId and replay only the exact approved input and fingerprint. A conflict requires a fresh preview.',
  },
  get_balances: {
    title: 'Balances and places',
    description: `Current balance of every money place (bank accounts, cards, cash, wallets, investments) and how far each is verified against bank statements, plus the ids of categories, income sources and people for other tools.

Returns {accounts:[{id, kind, name, currency, bankCode, numberMasked, systemRole, isSpendable, archived, balances:[Money], verification:{verifiedAsOf, verifiedBalance, pendingCount, estimatedSince, balanceKnown}|null}], categories:[{id, name}], incomeSources:[{id, name}], people:[{id, name}]}.
"Verified to the cent up to verifiedAsOf"; pendingCount lines after it are estimates since estimatedSince.
balanceKnown false: nothing anchors the account yet (no statement, no starting balance). The value is the movement Nett has recorded since estimatedSince. Say that an opening balance or statement is needed to report what it holds. Safe to spend leaves such accounts out.
Use for "how much do I have", "what is my ComBank balance", and to look up ids (accountId, categoryId, incomeAccountId, personId).`,
  },
  list_transactions: {
    title: 'List transactions',
    description: `Transactions, newest first, with optional filters.

Inputs: accountId, categoryId, personId, projectId (ids from get_balances); state: any of estimated (SMS/manual, not yet on a statement), confirmed (matched to a statement), needs_review, void; from/to YYYY-MM-DD inclusive (purchase date); search (description or merchant contains, case-insensitive); limit 1-200 (default 50); cursor = nextCursor of the previous page.
Returns {items:[{id, kind, state, source, purchaseDate, postedDate, occurredAt, description, merchant, account:{id,name}|null, amount: Money (signed: negative = money out of that account), counterpartLabel (category, person or transfer target), projectId, confidence 0-100, hasOpenQuestion, original: Money|null (foreign amount as the SMS stated it)}], nextCursor|null}.
Example: {"from":"2026-11-01","to":"2026-11-30","search":"SAMPLE CAFE"}`,
  },
  get_spending: {
    title: 'Spending report',
    description: `Spending totals for a date range, grouped by category (default), merchant, project or day.

Inputs: from/to YYYY-MM-DD (default: the current pay cycle, or this month before the first payday); groupBy category|merchant|project|day; includeProjects (default false: the personal view leaves out project-tagged spending; transfers and asset moves are never spending).
Returns {from, to, currency, total: Money, groups:[{key (category/project id, merchant name or date), label, total: Money, count, cap: Money|null, capUsedBps: number|null (basis points: 10000 = 100% of the cap)}]}.
Use for "where did my money go this month" and "am I over my eating-out cap". groupBy project lists project ids.`,
  },
  get_review_queue: {
    title: 'Open questions',
    description: `Questions Nett is asking the user: what was this spend, is this a transfer or a payment, which card authorisation was cancelled, is this ATM remainder a fee, how much cash do you have, move savings on payday.

Groups come first: two or more open "what was it?" questions about the same merchant (or the same description on one account), money in the same direction, one kind and one currency. One answer files them all and saves a rule. Answer each group with resolve_group (pass its key), then the singles with resolve_question.

Input: limit 1-50 (default 20; groups and singles together, groups first, but while there are groups, min(10, singles, limit - 1) slots stay for singles, so a long history never hides every single question).
Returns {groups:[{key (pass to resolve_group), label (merchant or description), kind, count (2 or more), total: Money (sum of the amounts, absolute), firstDate, lastDate, options:[{id, label, hint, action, rulable}], bestOptionId (Nett's best guess), representativeQuestionId, sample:[up to 3 of its transactions, newest first, same shape as list_transactions items]}], singles:[{id, kind, prompt (one plain line with amount and date), detail, options, bestOptionId (Nett's best guess; an id no option has, "", when it has none), amount: Money|null, urgent, transaction|null, createdAt}] (urgent first, then oldest), progress:{taught (groups answered in this backlog), total (taught + open groups)}|null (null when there is no group), heldMessages?:[{originalId, accountId, receivedAt, amount: Money|null (signed), date, reason "bank_feed_overlap", message}] (only when there are any: up to the 20 newest bank SMS of the last 31 days that Nett kept without adding a payment because the bank feed may already have it; one leaves the list once a feed posting or a manual add records its amount and day, and its merchant when it names one)}.
includeBankFeed: true also returns bankFeedHolds, the recent bank feed batches with held rows.
Ask the user unless the evidence settles it beyond doubt.`,
  },
  get_people_balances: {
    title: 'People balances',
    description: `Who owes whom. Returns {people:[{personId, name, balances:[Money] (positive = they owe the user, negative = the user owes them), lastActivity}]}.
Record a repayment with settle_person.`,
  },
  get_safe_to_spend: {
    title: 'Safe to spend today',
    description: `How much the user can spend today and still reach the next payday on plan: the last payday's income less savings, set-asides and upcoming bills (confirmed recurring charges not yet paid), never more than the accounts marked as spending money hold after those bills, spread over the days to the next payday. Before the first payday, or once the last one is more than a cycle old, there is no figure.

Returns {today: Money (never negative; whole currency units, cut down: report it without cents), overBy: Money|null (how far today's spending already exceeds today's share), cycle:{id, startsOn, endsOn, daysLeft (including today), income: Money|null, savings:{proposed: Money, status none|proposed|confirmed|skipped}|null, reserved, spentPersonal, spentToday, remaining (what is left of this cycle now)}|null, provisional (true whenever state is no_payday: before the first payday, or once the last one is more than a cycle old), spendableBalance: Money (spending-money accounts minus what cards owe, now), explanation (one sentence; quote it), state: no_payday|normal|limited_by_balance|over_today|used_up|payday_late, upcomingBills: Money}.
state no_payday: there is no figure; never report today as an amount, quote the explanation (it says whether no payday was seen yet or none recently).`,
  },
  get_goals: {
    title: 'Saving goals',
    description: `Saving goals with progress and the date they will be reached at the current saving rate.

Returns {goals:[{id, name, target: Money (the share to save when depositBps is set), fullPrice: Money, saved: Money, progressBps (10000 = 100%), monthlySavingRate: Money, projectedDate|null (null = not reachable at the current rate), targetDate|null, onTrack|null, explanation, unitLabel, unitPrice: Money|null, quantityMilli (quantity x 1000), depositBps}]}.
Per-unit goals (for example land priced per perch) move when the unit price changes: update it with set_plan section goal.`,
  },
  get_holdings: {
    title: 'Investments',
    description: `Money market funds, fixed deposits and manually valued assets.

Returns {holdings:[{id, accountId, kind mmf|fixed_deposit|manual_asset, name, value: Money (market or accrued value today), costBasis: Money, gain: Money, priceAsOf, priceStale (MMF price older than 7 days), maturityDate, daysToMaturity, detail}]}.
When priceStale is true, find the fund's latest unit price and send it with set_plan {"section":"holding_price","holdingId":"…","priceMicro":35456700,"asOf":"2026-12-01"} (priceMicro = price per unit in rupees x 1,000,000).`,
  },
  get_import_status: {
    title: 'Statement imports',
    description: `Bank statement imports and how far each account is verified.

Returns, without importId: {trackFrom (YYYY-MM-DD: the first day Nett counts; statement rows and SMS before it are left out)|null, imports:[ImportResult] (newest first; limit 1-50, default 10), accounts:[{id, name, verifiedAsOf, estimatedSince, pendingCount}]}; with importId: {import: ImportResult}.
ImportResult = {importId, status reconciled|held|failed|duplicate_file, account:{id,name}|null, bankCode, format, periodStart, periodEnd, opening, closing, ledgerClosing, difference (Money; zero when reconciled), heldReason:{kind, message, …}|null, summary:{rows, skippedDuplicates, beforeStart (rows dated before trackFrom, left out), matchedEstimates, created, feesSplit, feeLines, transfersPaired, refundsLinked, fxReplaced, flaggedNeverPosted, questionsRaised, openingAdjusted}|null, verifiedAsOf, createdAt}.
"held" means the file did not add up and nothing was applied: explain heldReason.message (a missing statement in between is the classic cause).`,
  },
  list_memory: {
    title: 'What Nett remembers',
    description: `The facts the user asked Nett to remember after confirming how a payment was split, newest first: a usual split with someone, what a merchant is, who a payment was for.

Returns {facts:[{id, fact (the fact in plain words), originalWords (what the user wrote, unedited), merchant:{key (the normalised merchant), label}|null, people:[{personId, name}], split:{category:{id, name}, myWeight, shares:[{personId, name, weight}]}|null, source:{transactionId|null, proposalId|null, date YYYY-MM-DD}, createdAt, updatedAt}]}.
split is a weight split, not amounts: the next payment to that merchant is shared in proportion to myWeight and each weight (all whole numbers, at least one above zero). Nett offers it to the user as a pre-filled answer; it never files a payment by itself. A split shows as null when its category or a person is no longer the user's.
Read only: an agent cannot change or delete what Nett remembers. The user does that in Nett.`,
  },
  add_transaction: {
    title: 'Add a transaction',
    description: `Record money the bank will not show yet or at all: a cash spend, a payment from a receipt, money lent to a friend, cash received.

Inputs: amount (positive Money), direction out (spent/paid) or in (received), description, date (YYYY-MM-DD in the user's time zone: today, the default, or earlier; a later day is refused), accountId (default for out: the Cash wallet; required for in). Classify with one of: categoryId (an expense category), incomeAccountId (in), personId (money to or from a person: they then owe the user, or the user owes them), split (a shared bill: categoryId for the user's share, myWeight, shares [{personId, weight}]). Optional projectId, merchant, note. Without a classification Nett files it as Uncategorised and asks.
Bank/card entries stay estimates until a statement row confirms them; cash entries are final.
${FEED_DUPLICATE}
Returns {transaction: {id, kind, state, description, amount: Money, account, counterpartLabel, lines:[…], …}}.
Example: {"amount":{"minor":85000,"currency":"LKR"},"direction":"out","description":"Lunch","categoryId":"<Eating out id>"}`,
  },
  resolve_question: {
    title: 'Answer a question',
    description: `Answer one open question (ids from get_review_queue). Give exactly one of:
- optionId: one of the question's options (for a cash_count question also give cashCountedMinor, the cash counted in minor units);
- custom: a classification that is not among the options: {"type":"categorize","categoryId"} | {"type":"person","personId"} | {"type":"split","categoryId","myWeight","shares":[{"personId","weight"}]} | {"type":"transfer","toAccountId"} (to another of the user's own accounts) | {"type":"income","incomeAccountId"} | {"type":"asset_sale"} (money in from selling something, e.g. a car: recorded as an asset sale, never income, never a rule) | {"type":"void","reason"} (it never happened).
saveAsRule (default true for rulable options): remember this answer for the same merchant/description from now on; it can auto-resolve other open questions.
Confirming payday savings the bank feed may already have moved is refused (conflict; the error carries refusal "bank_feed_duplicate" and transactionIds); only if the user says it is a different transfer, answer again with confirmNotDuplicate: true.
Returns {questionId, transactionId|null, rule:{id, summary}|null (undo with undo_rule), autoResolvedQuestionIds}. A question that is already answered gives an error.
Only answer what the user decided or what the evidence settles beyond doubt.`,
  },
  resolve_group: {
    title: 'Answer a group of questions',
    description: `Answer every open question of one group at once (groups and their keys come from get_review_queue). Each payment in the group is filed exactly as if its question had been answered on its own, and Nett saves the answer as a rule, so future payments like these are filed too. All or nothing: if any payment cannot take the answer, nothing changes.

Inputs: groupKey (the group's key, at most 300 characters), and exactly one of:
- optionId plus questionId: one of the group's options (one that files the payment: a category, a person, a split, a transfer or income), and the group's representativeQuestionId you read it from. Option ids are positions in that question's list, so Nett resolves the option against that question; if it has left the group since, the call fails and you read the queue again;
- custom (no questionId needed): {"type":"categorize","categoryId"} | {"type":"person","personId"} | {"type":"split","categoryId","myWeight","shares":[{"personId","weight"}]} | {"type":"transfer","toAccountId"} (to another of the user's own accounts) | {"type":"income","incomeAccountId"}.
Returns {groupKey, rule:{id, summary} (always saved; undo_rule with rule.id reverts it and sends every payment in the group back to review), resolvedQuestionIds, transactionIds (every payment the answer filed)}.
Errors: not_found when the group has no open question; invalid_input when only one question is left (answer it with resolve_question), when the answer cannot be saved as a rule, when an optionId comes without its questionId, or when the group changed since get_review_queue (read it again).
Example: {"groupKey":"m:debit:SAMPLE CAFE","questionId":"<representativeQuestionId>","optionId":"a"}
Only answer what the user decided or what the evidence settles beyond doubt.`,
  },
  add_rule: {
    title: 'Add a rule',
    description: `Teach Nett how to file transactions from now on (and, with applyToExisting, default true, the ones still waiting for review).

Inputs: matchField merchant|description; matchOp equals|starts_with|contains; pattern (2-120 chars, case-insensitive; merchants are normalised upper-case, e.g. "SAMPLE CAFE"); direction debit (money out)|credit (money in)|any (default); amountMinMinor/amountMaxMinor (minor units); accountId to limit it to one account. action: {"type":"categorize","categoryId"} | {"type":"person","personId"} | {"type":"split","categoryId","myWeight","shares"} | {"type":"transfer","toAccountId"} | {"type":"income","incomeAccountId"} | {"type":"tag","projectId"} (adds a project on top of other rules).
Returns {rule:{id, summary, matchField, matchOp, pattern, direction, action, hitCount, active, …}}. Undo with undo_rule.
Example: {"matchField":"merchant","matchOp":"equals","pattern":"SAMPLE SUPERMARKET","direction":"debit","action":{"type":"categorize","categoryId":"<Groceries id>"}}`,
  },
  undo_rule: {
    title: 'Undo a rule',
    description: `Turn a rule off and send every transaction it filed back to review (each gets a fresh question). Idempotent.
Returns {ruleId, revertedTransactionIds}.`,
  },
  import_statement: {
    title: 'Import a bank statement',
    description: `Import a statement export the user gave you (ComBank CSV, Sampath XLSX, ...). Nett checks the file adds up with itself, skips rows already imported, matches estimates, creates what is missing (fees, interest, missed SMS) and verifies the closing balance to the cent. If anything does not add up the import is "held" and nothing is applied.

Inputs: fileName (with its extension), contentBase64 (the file bytes, base64; at most about 5 MB), mimeType (optional; guessed from the extension), accountId (only when the file does not name the account).
Rows dated before the first day Nett counts (trackFrom in get_import_status) are left out, and the statement opens with its own running balance at the end of the day before; a statement that ends before that day is held (heldReason.kind before_track_from) with nothing imported.
Returns {import: ImportResult} (see get_import_status). The same file twice gives status duplicate_file.`,
  },
  record_cash_count: {
    title: 'Record a cash count',
    description: `Record how much cash the user physically has: countedMinor (minor units, 0 or more), accountId (default: the Cash wallet). Nett posts the difference from the expected balance as untracked cash spending (or as cash found).
Returns {countId, expected: Money, counted: Money, gap: Money (expected - counted; positive = untracked spending), transactionId|null}.
Example: {"countedMinor":1250000} for Rs 12,500.00.`,
  },
  attach_receipt: {
    title: 'Attach a receipt',
    description: `Store a receipt or bill (photo or PDF) as evidence. Nett never reads images: read it yourself and pass what you extracted.

Inputs: imageBase64 (the file, base64), mimeType image/jpeg|image/png|image/webp|image/heic|application/pdf, fileName, extracted {merchant, date YYYY-MM-DD, total: Money, categoryId, items:[{label, amount}], note}. With transactionId it attaches to that transaction. Otherwise it creates an estimated purchase on accountId, or on "Unassigned payment" when the paying account is unknown; the card SMS or statement line joins it later instead of counting it twice.
${FEED_DUPLICATE}
Returns {originalId, transactionId, created (false = attached to an existing transaction), joined (true = matched an existing bank/card line)}.`,
  },
  settle_person: {
    title: 'Settle with a person',
    description: `Record a repayment between the user and a person (ids from get_balances people or get_people_balances): direction they_paid_me or i_paid_them, amount (positive Money), accountId where the money moved (bank, cash or wallet, in the amount's currency), optional date (YYYY-MM-DD in the user's time zone: today, the default, or earlier; a later day is refused) and note.
${FEED_DUPLICATE}
Returns {transaction: {id, kind, state, amount: Money, …}}.
Example: {"personId":"…","amount":{"minor":100000,"currency":"LKR"},"direction":"they_paid_me","accountId":"<Cash id>"}`,
  },
  set_plan: {
    title: 'Change the plan',
    description: `Change one section of the plan per call. Fields by section:
- savings: mode none|fixed|percent, value (minor units for fixed; basis points for percent, 1000 = 10%), fromAccountId, toAccountId.
- reserved: amountMinor (fixed commitments held back each pay cycle).
- income: accountId (existing source) or name (new), isSalary, payerPattern (text on the credit line), expectedMinor, expectedDay (1-31).
- cap: categoryId, capMinor (null removes the cap).
- shared_bill: template {id?, name, matchPattern, accountId?, myCategoryId, myWeight, shares:[{personId, weight}], active?}.
- goal: goal {id?, name, targetMode fixed (targetMinor) | per_unit (unitLabel, unitPriceMinor, quantityMilli = quantity x 1000), depositBps? (save only this share), fundingAccountIds?, fundingHoldingIds?, targetDate?, archived?}.
- holding: holding {id?, kind mmf (unitsMicro = units x 1,000,000) | fixed_deposit (principalMinor, rateBps, startDate, maturityDate, reminderDays?) | manual_asset (manualValueMinor, valuedOn?), name, accountId?, closed?}.
- holding_price: holdingId, priceMicro (price per unit in major units x 1,000,000: Rs 35.4567 = 35456700), asOf YYYY-MM-DD, source (default agent).
- project: project {id?, name, budgetMinor?, status active|done|archived}.
- savings_decision: cycleId, decision confirm|skip, amountMinor? (payday savings transfer), confirmNotDuplicate? (only after a bank_feed_duplicate refusal the user has seen and said is a different transfer).
Unknown fields are rejected. Returns {plan:{savings, reserved, defaultCycleDays, incomeProfiles, caps, sharedBills, projects}}.
Example: {"section":"cap","categoryId":"<Eating out id>","capMinor":2500000}`,
  },
  explain_question: {
    title: 'Work out a payment from words',
    description: `"Something else" for one payment question (kind categorize or transfer_or_spend, about money the user paid): Nett's AI reads what the user says happened into an exact preview of what Confirm would write. Nothing reaches the ledger until confirm_proposal.

${AI_DISCLOSURE.approved ? `Privacy (disclosure ${AI_DISCLOSURE.version})\n${AI_DISCLOSURE.intro}\n${AI_DISCLOSURE.sentHeading}\n${AI_DISCLOSURE.sent.join('\n')}\n${AI_DISCLOSURE.neverSentHeading}\n${AI_DISCLOSURE.neverSent.join('\n')}\n${AI_DISCLOSURE.control}` : 'OpenAI calls remain disabled while the disclosure is under review.'}
Send only what the user told you.
Inputs: questionId (from get_review_queue), text (the user's words, 1-1,000 characters).
Returns {proposalId, version, understood, followUp:{question, kind new_person|owes_or_gift|amounts|unclear}|null, preview:[drafts], remember:{fact, merchant, people, split}|null}.
Drafts: {kind:"payment", total, myShare:{categoryId, categoryName, amount}|null, shares:[{person, amount, relation owes|gift|already_paid}]} · {kind:"repayment", transactionId, person, amount} (an incoming payment filed as the person paying back) · {kind:"cash", person, amount, direction} · {kind:"new_person", key, name} · {kind:"person_balance", person, change} (what the drafts do to who owes what). A draft kind you don't know: don't confirm.
A followUp blocks Confirm: ask the user and send their answer with answer_proposal. understood false: nothing usable came out; offer the question's options.
Errors: ai_unavailable with a reason (off: AI is off for the user, or not consented, or unavailable; cap; outage; timeout): fall back to the question's options. rate_limited: at most 30 calls an hour. A new explain_question replaces the question's earlier proposal. A proposal expires 30 minutes after its last change.`,
  },
  answer_proposal: {
    title: 'Answer a follow-up',
    description: `Send the user's answer to a proposal's followUp (or more words about the payment). The text goes to OpenAI like explain_question's.
Inputs: proposalId, text (1-1,000 characters), and version (the version of the follow-up shown to the user).
Returns the same shape as explain_question: the same proposalId with version one higher. Errors: conflict with refusal confirmed, undone or moved_on (another answer got there first: read it again), not_found when expired, ai_unavailable as for explain_question.`,
  },
  confirm_proposal: {
    title: 'Confirm a proposal',
    description: `Write exactly the drafts of a proposal's preview, after the user agreed to them. Works for explain_question's proposals and for a remembered split offered on a question (get_review_queue's proposal).
Inputs: proposalId, version (the version whose preview the user saw: recommended; a newer version refuses moved_on).
Returns {proposalId, created:[{kind cash|new_person, id}], changed:[{kind payment|repayment, transactionId}], undo:{proposalId, version} (pass to undo_proposal)}. Confirming again returns the same result.
Refusals (conflict, with refusal): follow_up_pending (answer it first), moved_on, stale (the payment changed since: explain it again), undone. Saves no rule.`,
  },
  undo_proposal: {
    title: 'Undo a confirmed proposal',
    description: `Take back everything a confirm_proposal wrote: cash entries are voided (they stay in history), the payments go back as they were and their question is asked again, and a person Confirm added is archived if nothing else uses them.
Inputs: proposalId, version (the confirm result's undo.version).
Returns {proposalId, undone (false when it was already undone: nothing changed), voided, restored, archivedPeople}. Refused (conflict, refusal statement|bank_message|linked|counted_since|changed|already_void) once anything it wrote changed since. A remembered fact stays.`,
  },
  remember_proposal: {
    title: 'Remember a proposal',
    description: `Keep a confirmed proposal's offer (its remember field) as something Nett remembers: a plain fact, and for a split with a merchant, a pre-filled answer offered on that merchant's next payments. Only after confirm_proposal, and only once: a repeat returns the same fact.
Inputs: proposalId.
Returns the fact as list_memory shows it, plus replaced:{factId, fact}|null (the merchant's earlier split, replaced and deleted). Refusals (conflict): not_confirmed, undone, nothing_to_remember, already_remembered (it was remembered and the user deleted it since).`,
  },
};
