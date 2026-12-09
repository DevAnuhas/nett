# Bank feed reconciliation over MCP

Nett accepts normalized observations from an already authorized connector. The connector owns bank access, credentials, polling, provenance of source identifiers and the decision to submit a verified match. Keep raw responses and bank identity on the connector side. Feed observations are separate from genuine statements. Use `import_statement` for the original statement when it is available.

## Contract

| Tool                   | Scope          | Request                         | Result                                                                                                                                                                  |
| ---------------------- | -------------- | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `preview_bank_feed`    | Read           | One batch below                 | The exact proposal, `captureHash`, `previewFingerprint`, current `verifiedAsOf`, coverage limitations and row decisions, or the receipt if that batch already committed |
| `apply_bank_feed`      | Read and write | `{ batch, previewFingerprint }` | The committed receipt, including each occurrence and any created or linked transaction ID                                                                               |
| `get_bank_feed_status` | Read           | `{ batchId }`                   | The owner's committed receipt or `{ status: "not_recorded", batchId }`                                                                                                  |

The batch has `batchId`, `sourceId`, `accountId` and `captureId` UUIDs, a `coverage` object with inclusive `from` and `to` booking dates, an optional `statementAnchorId`, and 1–40 `rows`. A preview request fits within 96 KiB. Coverage spans at most 31 days. Each observation has an `occurrenceId`, `state` (`booked`, `pending` or `hold`) and a signed `{ minor, currency }` amount. Negative means money out. `minor` is a nonzero safe integer in minor units. The optional fields are `eventId`, `purchaseDate`, `effectiveDate`, `bookingDate`, `description` (1–120 characters) and `matchTransactionId`. Use a short normalized merchant or payment label for the description. Dates use `YYYY-MM-DD`. Account balance readings and completeness flags are outside the schema.

- Use `accountId` from Nett's balances. Choose one opaque `sourceId` for this account and reuse it. Nett pins both sides of that mapping on the first apply.
- Keep each `captureId` and `batchId` fixed for retries. Within that immutable normalized capture, use a distinct opaque `occurrenceId` for every row. Keep it with the row through reordering. A repeating row sequence, row index or amount/date/description fingerprint is insufficient across captures.
- Supply `eventId` only when the private connector can associate the same independently stable source event with that opaque UUID across captures. Leave uncertain identity absent. Two truly independent events may share identical facts and still have different event IDs, and stay two movements. The same event ID with changed facts holds as `known_event_conflict`. A repeated ID within one capture is held.
- Nett never derives or enforces a group or role identity. One bank reference often groups several distinct movements on one effective date (purchases, a withdrawal, a return), so each row needs its own `eventId`. A duplicated reference, a row ordinal or a fact hash is never a unique id.
- Version the normalizer that produces `eventId` and never change it in place. A new `eventId` for a movement Nett already has is, by design, a second movement.
- `statementAnchorId` comes from the latest reconciled Nett statement for this account. `get_import_status` can locate it. The preview reports whether it matches the current checkpoint. An anchor is optional. A booked observation needs at least one actual date. Leave unknown dates absent. Nett uses the purchase date, then effective date, then booking date for the existing ledger date field, and preserves each supplied date separately. A supplied booking date must fall in the requested window. A purchase or effective date can fall outside it. The capture does not certify coverage or balances.

## Decisions

| Decision  | Effect                                                                                                                                                                                                                                                        |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `observe` | Records another occurrence pointing to an existing canonical event. The event facts and current linked ledger line must still agree.                                                                                                                          |
| `link`    | Records the association to an explicitly supplied, uniquely matching existing transaction. The account leg, sign, currency and known dates must agree. An ID-less observation can link only via the independently verified statement row of that transaction. |
| `create`  | Posts one new estimated movement when booked evidence has a stable event identity, a real date, and no possible match in the ledger (below). A statement later verifies it. Use the apply receipt to get its transaction ID.                                  |
| `hold`    | Keeps an observation with no ledger mutation. Reasons include pending authorizations, holds, unclear dates or identity, verified-period overlap, changed facts, possible duplicates, folded amounts and aggregate balance limits.                             |

A ledger line is a possible match when a supplied date is within seven days of its purchase or clearing day and the statement matcher's own scoring (`estimateMode`) would take it: the same sign; equal; a foreign-currency estimate within 5 % at name similarity 0.6; any other within 10 % at 0.8. A missing or empty description on either side cannot rule a match out; a posting the feed made without a description counts as having none. Two same-day, same-sign movements whose exact sum is an existing line also hold (`folded_overlap`), whatever their identity: two rows of one capture, or a new row and a posting an earlier capture made. Lines another event already owns are not candidates.

**Known gap, the statement matcher's own.** When a foreign-currency SMS estimate is already in the ledger and the feed then books the movement more than 5 % away from that estimate, or under a name less than 0.6 similar, the feed row is not a possible match and posts a second movement. A statement would do the same. The never-posted question catches the SMS estimate once a statement covers its days. A connector that cannot keep descriptions comparable should expect it.

Feed postings use the existing agent source and estimated state, and the person's rules, templates and history like any new entry. Unclassified debits wait on Uncategorised and credits on Unidentified, with the usual question. Every row posts on its own facts; a fee is found like any other payment. Feed apply leaves prior financial facts intact. Its postings run pay-cycle detection and memory, with no instant alert and no model job. Only statements move the checkpoint or clear a bank leg. A missing feed row says nothing about whether an SMS will post.

The account posting lock serializes feed apply, routed monetary SMS, manual entries, receipts on a bank account, savings confirmations and statement imports. A later SMS checks the feed with the same scoring, from the SMS side: a refund is never the purchase, and a foreign-currency SMS holds when any same-sign feed posting is in the window, because its amount cannot be compared before conversion. An SMS that is exactly one feed posting adds its evidence to it. Any other possible match holds the SMS without a new movement. The review queue lists the 20 messages most recently held in the last 31 days as `heldMessages`, counting from when each was held: a message held again after its payment was voided shows for 31 days from then, however long ago it arrived (amount, day, words, never the text), on the web's Questions page, the app API and `get_review_queue`. A held message leaves the list as evidence of its payment only when a feed posting or link, or a manual add, records it: exactly one payment passes the SMS join's exact test (the same signed amount and day, and the SMS's merchant when it names one) among the join's candidates, the account's feed postings in the window without SMS evidence, together with the new payments, and that one is new. This is the join's exact test and candidates, not its whole decision: the join also holds when another posting merely could be the message, which is usually why it was held, so adding the payment by hand would otherwise never clear the hold. A read cut off at its limit holds. Messages are taken oldest first; one held before its merchant was kept stays held. A settlement or a receipt never takes one. Voiding or undoing that payment, or a first statement replacing the typed starting balance it settled into, gives the message back to held, audited, with its SMS taken off the voided entry, and an Undo of the add is never refused because of it. Voiding it as a duplicate of another payment (a never-posted question's "It's the … row") moves the message to that kept payment instead, audited as `message.moved`, when the kept payment passes the test a new one must: it is the only payment that fits the join's exact test among the join's candidates, and it has no SMS yet. Otherwise the message is held again. There is no person-facing dismiss yet.

A manual add or a savings move that may duplicate a feed movement is refused as a conflict with `detail.refusal: "bank_feed_duplicate"` and the existing `transactionIds` (the app API's error carries both); the message names the first payment and says only what happened, the same for every client. Show them; only when the person says it is a different payment, send the same entry, answer or `savings_decision` again with `confirmNotDuplicate: true`. A feed posting that came without a description gives no rule or question group either, so one answer about it never files every nameless movement. A resemblance of merchant alone, with another amount or day, is not refused. A genuine statement clears estimates through the ordinary statement matcher. It holds when an unmatched feed posting was booked in its period, or contradicts a row the statement would add. An opening balance or a statement is still needed to interpret an unanchored running sum as an account balance.

Pass `includeBankFeed: true` to `get_review_queue` to also read recent `bankFeedHolds`. Batch holds describe historical dispositions in immutable receipts. For an unmatched proposed link, verify it independently and preview a new capture with the existing transaction ID. Use the true exported statement for a folded or otherwise uncertain association.

## Synthetic example and recovery

Call `preview_bank_feed` using a read+write grant when planning to apply:

```json
{
  "batchId": "11111111-1111-4111-8111-111111111111",
  "sourceId": "22222222-2222-4222-8222-222222222222",
  "accountId": "33333333-3333-4333-8333-333333333333",
  "captureId": "44444444-4444-4444-8444-444444444444",
  "coverage": { "from": "2026-12-01", "to": "2026-12-08" },
  "rows": [
    {
      "occurrenceId": "55555555-5555-4555-8555-555555555555",
      "state": "booked",
      "eventId": "66666666-6666-4666-8666-666666666666",
      "amount": { "minor": -1201, "currency": "LKR" },
      "purchaseDate": "2026-12-03"
    }
  ]
}
```

For this synthetic account with no prior matching movement, the proposal is `create`. Its booking date is null because the feed only supplied a purchase date. Use the identical batch as `batch` in `apply_bank_feed` and copy the exact `previewFingerprint` from the reviewed preview. Applying this example adds an estimated debit of 1,201 minor units and its balancing line. The receipt returns the new transaction ID. The fingerprint covers the grant, normalized capture, account, statement anchor, relevant ledger and source state, and the account's projected balance. It never binds the exact balances of shared accounts such as Uncategorised, so an unrelated posting elsewhere leaves a preview fresh. An exact reordered retry returns the original committed receipt. Changed content on an already applied capture or batch conflicts. A stale preview of an unapplied batch needs a fresh preview before approval. Revocation, renewed OAuth consent, or a scope change invalidates the previous grant generation.

Preview-only requests leave credential usage untouched, including legacy JSON-RPC batches. A batch that also requests other tools follows their normal authorization, usage and audit rules. Large mixed batches recheck authorization after reading the body.

After an ambiguous response, call `get_bank_feed_status` with `{"batchId":"11111111-1111-4111-8111-111111111111"}`. `applied` is terminal and returns the original outcomes. `not_recorded` can mean an apply is still in flight. If there is still authorization to apply, keep the same batch and replay the exact approved input and fingerprint. The second call serializes with the first. Do not mint a fresh batch ID to recover from a timeout. Start over and account deletion remove feed lineage with the ledger.
