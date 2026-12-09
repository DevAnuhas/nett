# Bank feed reconciliation over MCP

Nett accepts normalized observations from an already authorized connector. The connector owns bank access, credentials, polling, provenance of source identifiers and the decision to submit a verified match. Keep raw responses and bank identity on the connector side. Feed observations are separate from genuine statements. Use `import_statement` for the original statement when it is available.

## Contract

| Tool                   | Scope          | Request                         | Result                                                                                                                                                                  |
| ---------------------- | -------------- | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `preview_bank_feed`    | Read           | One batch below                 | The exact proposal, `captureHash`, `previewFingerprint`, current `verifiedAsOf`, coverage limitations and row decisions, or the receipt if that batch already committed |
| `apply_bank_feed`      | Read and write | `{ batch, previewFingerprint }` | The committed receipt, including each occurrence and any linked or created transaction ID                                                                               |
| `get_bank_feed_status` | Read           | `{ batchId }`                   | The owner's committed receipt or `{ status: "not_recorded", batchId }`                                                                                                  |

The batch has `batchId`, `sourceId`, `accountId` and `captureId` UUIDs, a `coverage` object with inclusive `from` and `to` booking dates, an optional `statementAnchorId`, and 1–40 `rows`. A preview request fits within 96 KiB. Coverage spans at most 31 days. Each observation has an `occurrenceId`, `state` (`booked`, `pending` or `hold`) and a signed `{ minor, currency }` amount. Negative means money out. `minor` is a nonzero safe integer in minor units. The optional fields are `eventId`, `purchaseDate`, `bookingDate`, `description` (1–120 characters) and `matchTransactionId`. Dates use `YYYY-MM-DD`. Account balance readings and completeness flags are outside the schema.

- Use `accountId` from Nett's balances. Choose one opaque `sourceId` for this account and reuse it. Nett pins both sides of that mapping on the first apply.
- Keep each `captureId` and `batchId` fixed for retries. Within that immutable normalized capture, use a distinct opaque `occurrenceId` for every row. Keep it with the row through reordering. A repeating row sequence, row index or amount/date/description fingerprint is insufficient across captures.
- Supply `eventId` only when the private connector can associate the same independently stable source event with that opaque UUID across captures. Leave uncertain identity absent. Two truly independent events may share identical facts and still have different event IDs. A repeated ID within one capture is held.
- `statementAnchorId` comes from the latest reconciled Nett statement for this account. `get_import_status` can locate it. This authorizes only the estimate path beyond the verified date. Reported purchase dates can precede the requested booking window. The preview flags this and requires actual booking evidence within the window.

## Decisions

| Decision          | Effect                                                                                                                                                                                                                                                                                                                                      |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `observe`         | Records another occurrence pointing to an existing canonical event. The event facts and current linked ledger line must still agree.                                                                                                                                                                                                        |
| `link`            | Records the association to an explicitly supplied, uniquely matching existing transaction. The account leg, sign, currency and known dates must agree. An ID-less observation can link only via the independently verified statement row of that transaction.                                                                               |
| `create_estimate` | Posts a balanced pending bank leg through the existing `agent` and `estimated` transaction contract. Requires a stable event identity, actual purchase and booking dates, a genuine current statement anchor and no competing ledger evidence. The existing Questions queue handles classification without an instant alert or a model job. |
| `hold`            | Records just the observation disposition. Reasons cover pending authorizations, holds, uncertain identity, dates or coverage, changed facts, competing ledger matches and missing anchors. It never creates, voids or edits a ledger transaction.                                                                                           |

The matcher is deliberately conservative. Potential same-value collisions and nearby possible split movements can hold an otherwise valid-looking observation. Two observations targeting one transaction cannot link in the same batch. A missing feed observation says nothing about whether an SMS estimate will post. All feed estimates remain pending until normal reconciliation. Applying a batch cannot move a checkpoint, advance `verifiedAsOf`, clear an existing leg, or fabricate a balance adjustment. Pass `includeBankFeed: true` to `get_review_queue` to include the newest batch holds alongside the ordinary review queue. Each batch receipt is immutable, so these are historical dispositions rather than live unresolved counts.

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
      "state": "pending",
      "amount": { "minor": -1201, "currency": "LKR" },
      "purchaseDate": "2026-12-03"
    }
  ]
}
```

This returns a `hold` with reason `pending`. Use the identical batch as `batch` in `apply_bank_feed` and copy the exact `previewFingerprint` from the reviewed preview. Applying this example would record the held receipt and leave the ledger alone. The fingerprint covers the grant, normalized capture, account, statement anchor and relevant ledger and source state. An exact reordered retry returns the original committed receipt. Changed content on an already applied capture or batch conflicts. A stale preview of an unapplied batch needs a fresh preview before approval.

After an ambiguous response, call `get_bank_feed_status` with `{"batchId":"11111111-1111-4111-8111-111111111111"}`. `applied` is terminal and returns the original outcomes. `not_recorded` can mean an apply is still in flight. If there is still authorization to apply, keep the same batch and replay the exact approved input and fingerprint. The second call serializes with the first. Do not mint a fresh batch ID to recover from a timeout. Start over and account deletion remove feed lineage with the ledger.
