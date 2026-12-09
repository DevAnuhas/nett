# Bank feed reconciliation over MCP

Nett accepts normalized observations from an already authorized connector. The connector owns bank access, credentials, polling, provenance of source identifiers and the decision to submit a verified match. Keep raw responses and bank identity on the connector side. Feed observations are separate from genuine statements. Use `import_statement` for the original statement when it is available.

## Contract

| Tool                   | Scope          | Request                         | Result                                                                                                                                                                  |
| ---------------------- | -------------- | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `preview_bank_feed`    | Read           | One batch below                 | The exact proposal, `captureHash`, `previewFingerprint`, current `verifiedAsOf`, coverage limitations and row decisions, or the receipt if that batch already committed |
| `apply_bank_feed`      | Read and write | `{ batch, previewFingerprint }` | The committed receipt, including each occurrence and any created or linked transaction ID                                                                               |
| `get_bank_feed_status` | Read           | `{ batchId }`                   | The owner's committed receipt or `{ status: "not_recorded", batchId }`                                                                                                  |

The batch has `batchId`, `sourceId`, `accountId` and `captureId` UUIDs, a `coverage` object with inclusive `from` and `to` booking dates, an optional `statementAnchorId`, and 1–40 `rows`. A preview request fits within 96 KiB. Coverage spans at most 31 days. Each observation has an `occurrenceId`, `state` (`booked`, `pending` or `hold`) and a signed `{ minor, currency }` amount. Negative means money out. `minor` is a nonzero safe integer in minor units. The optional fields are `eventId`, `posting`, `purchaseDate`, `effectiveDate`, `bookingDate`, `description` (1–120 characters) and `matchTransactionId`. Use a short normalized merchant or payment label for the description. Dates use `YYYY-MM-DD`. Account balance readings and completeness flags are outside the schema.

- Use `accountId` from Nett's balances. Choose one opaque `sourceId` for this account and reuse it. Nett pins both sides of that mapping on the first apply.
- Keep each `captureId` and `batchId` fixed for retries. Within that immutable normalized capture, use a distinct opaque `occurrenceId` for every row. Keep it with the row through reordering. A repeating row sequence, row index or amount/date/description fingerprint is insufficient across captures.
- Supply `eventId` only when the private connector can associate the same independently stable source event with that opaque UUID across captures. Leave uncertain identity absent. Two truly independent events may share identical facts and still have different event IDs. A repeated ID within one capture is held. If a stable source reference identifies a group, use `posting: { groupId, role }` instead. Map it to an opaque stable group UUID and a verified role of `principal` or `fee`. Use that pair only if it identifies exactly one posting. Two fees sharing the same group and role need their own independent event IDs or must stay held.
- `statementAnchorId` comes from the latest reconciled Nett statement for this account. `get_import_status` can locate it. The preview reports whether it matches the current checkpoint. An anchor is optional. A booked observation needs at least one actual date. Leave unknown dates absent. Nett uses the purchase date, then effective date, then booking date for the existing ledger date field, and preserves each supplied date separately. A supplied booking date must fall in the requested window. A purchase or effective date can fall outside it. The capture does not certify coverage or balances.

## Decisions

| Decision  | Effect                                                                                                                                                                                                                                                        |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `observe` | Records another occurrence pointing to an existing canonical event. The event facts and current linked ledger line must still agree.                                                                                                                          |
| `link`    | Records the association to an explicitly supplied, uniquely matching existing transaction. The account leg, sign, currency and known dates must agree. An ID-less observation can link only via the independently verified statement row of that transaction. |
| `create`  | Posts one new movement when booked evidence has a stable event or posting identity, a real date, and no competing ledger evidence. The ledger keeps the movement pending for statement verification. Use the apply receipt to get its transaction ID.         |
| `hold`    | Keeps an observation with no ledger mutation. Reasons include pending authorizations, holds, unclear dates or identity, verified-period overlap, changed facts, possible duplicates, folded amounts and aggregate balance limits.                             |

Feed postings use the existing agent source and estimated state. Unclassified debits and credits use the existing review queue, and identified fees use Bank fees. Feed apply leaves prior financial facts intact and enqueues no instant alert or model job. Only statements move the checkpoint or clear a bank leg. A missing feed row says nothing about whether an SMS will post.

The account posting lock serializes feed apply, routed monetary SMS, manual entries and statement imports. Late SMS adds evidence to one compatible feed transaction. Ambiguous SMS is retained without a new movement. A manual add that could duplicate a feed movement returns a conflict. A genuine statement clears estimates through the ordinary statement matcher and can hold on contradictory overlap. An opening balance or a statement is still needed to interpret an unanchored running sum as an account balance.

Pass `includeBankFeed: true` to `get_review_queue` to read recent `bankFeedHolds` and `bankFeedSmsHolds` without raw bank text. Batch holds describe historical dispositions in immutable receipts. For an unmatched proposed link, verify it independently and preview a new capture with the existing transaction ID. Use the true exported statement for a folded or otherwise uncertain association.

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

For this synthetic account with no prior matching movement, the proposal is `create`. Its booking date is null because the feed only supplied a purchase date. Use the identical batch as `batch` in `apply_bank_feed` and copy the exact `previewFingerprint` from the reviewed preview. Applying this example adds a pending debit of 1,201 minor units and its balancing line. The receipt returns the new transaction ID. The fingerprint covers the grant, normalized capture, account, statement anchor and relevant ledger and source state. An exact reordered retry returns the original committed receipt. Changed content on an already applied capture or batch conflicts. A stale preview of an unapplied batch needs a fresh preview before approval. Revocation, renewed OAuth consent, or a scope change invalidates the previous grant generation.

Preview-only requests leave credential usage untouched, including legacy JSON-RPC batches. A batch that also requests other tools follows their normal authorization, usage and audit rules. Large mixed batches recheck authorization after reading the body.

After an ambiguous response, call `get_bank_feed_status` with `{"batchId":"11111111-1111-4111-8111-111111111111"}`. `applied` is terminal and returns the original outcomes. `not_recorded` can mean an apply is still in flight. If there is still authorization to apply, keep the same batch and replay the exact approved input and fingerprint. The second call serializes with the first. Do not mint a fresh batch ID to recover from a timeout. Start over and account deletion remove feed lineage with the ledger.
