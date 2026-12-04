# Bank feed: reconciling a caller's feed snapshot through MCP (design, phase 1)

**Status:** proposal for the orchestrator's review. Nothing here is implemented. The migration timestamp and the decision number are assigned at review. The tool names and schemas in §4 are what gets relayed to the external adapter's author.

**Boundary (D-100):** Nett gets no bank credentials, NIC or IAC fields, bank endpoints, ePassbook package, connector, scheduled polling, bank-connection UI or onboarding change. Nett only receives normalised rows from a generic caller. It never contacts a bank, and it never treats the caller's rows as bank-signed evidence. Every example in this document is synthetic.

## 1. Summary

An external agent the owner runs reads a bank feed somewhere else. It sends Nett a **snapshot**: one account, one source label, when the snapshot was captured, the date range it covers, how complete the caller says it is, and the posted rows in exact integer minor units. Pending card holds and balances come with it as evidence. Nett previews the snapshot with zero mutation, then applies the same snapshot atomically and idempotently against the ledger:

- a row already recorded is skipped;
- a row that an estimate already represents (an SMS, a manual or agent entry, a receipt) is linked to that estimate as evidence;
- a row nothing represents becomes a new **estimate** (source `feed`);
- anything that does not add up, or that could belong to more than one estimate, **holds the snapshot** with a reason, and nothing is written to the ledger.

A feed is never a statement. It never clears a line, writes a checkpoint, sets "Verified to the cent", flags an estimate as never posted, or overwrites a balance. When the statement arrives, it reconciles feed estimates exactly as it reconciles SMS estimates.

| Tool                   | Scope      | What it does                                                                                    |
| ---------------------- | ---------- | ----------------------------------------------------------------------------------------------- |
| `preview_bank_feed`    | read       | Plans the snapshot in a read-only transaction and returns what apply would do, with its digest. |
| `apply_bank_feed`      | read_write | Applies exactly the previewed plan, once, in one transaction. Retries return the stored result. |
| `get_bank_feed_status` | read       | Reads a stored snapshot back by its key, or lists recent snapshots and each source's coverage.  |

## 2. What exists today (findings)

- **`import_statement`** (`imports.importStatement`, ARCHITECTURE §5.2) takes a bank file, runs a bank plug-in's parser, and, when everything adds up to the cent, **clears** lines (`clear_state = 'cleared'`, `statement_row_id`), writes a **checkpoint** and shows "Verified to the cent up to <date>". `checkpoints.import_id` is `NOT NULL` and references `statement_imports`, so the schema itself refuses a checkpoint without a statement import. Feeding a snapshot through this path would mean forging a statement: ruled out by the brief and by principle 4 (the bank statement is the truth).
- **`add_transaction`** (`entries.addTransaction`) is not idempotent: a retry adds the row again. It has no source label, coverage or balance evidence, and no matching against SMS estimates.
- **Statement matching** (`core/reconcile/matching.ts`, D-008) is greedy: exact amount, `txnDate ∈ [P−1, P+6]`, then closer date, merchant similarity and age decide. That is right for a statement, because the closing-balance check proves the whole result. A feed has no such proof, so it cannot pick between look-alikes. The feed reuses the candidate rules (window, tolerances) but replaces the greedy choice with a unique-best rule and a hold (§8).
- **Row fingerprints** (`rowFingerprintSources`) are `accountId ‖ txnDate ‖ amount ‖ balance ?? '' ‖ normalised description ‖ occurrence index`. The occurrence index is what keeps two identical rows in one file apart. The feed reuses the same idea with the source label added (§7).
- **Locks.** Statement imports take a per-place advisory lock (`lockPlace(ctx, 'import', placeId)`). SMS ingest locks per owner + (sender, text). `build/parity-entries` (not merged) changes `loadPendingLines`, which lives in `engine/import-load.ts` and is shared by statement import and SMS ingest (`engine/sms-load.ts` calls it), to lock the candidate transactions: `order by t.id for update of t`. Undo on that branch locks the transaction row, then cash-count place locks. The feed takes exactly the statement import's locks in the same order (§6.5).
- **`SELECT … FOR UPDATE` cannot run in a read-only transaction.** Once the parity change lands, the preview must load candidates without the lock (§6.5).
- **Evidence** (`nett.evidence`) has roles `sms`, `statement_row`, `receipt`, `manual`, `agent`. Nothing can say "a feed row from source X saw this". `txn_source` has no value for rows that came from a feed. These two gaps are the minimal additive schema change (§9).
- **The iPhone app decodes `TxnSource` and `EvidenceRole` as open enums** (`NettKit/Models/Enums.swift`, `case unknown(String)` and `Content.other`). A new value does not break a shipped app.

## 3. Shape: why a preview/apply pair plus a readback

| Option                                                       | Zero-mutation preview                                                                                      | Idempotent apply                                                 | Readback after a timeout                  | Verdict     |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ----------------------------------------- | ----------- |
| One tool, `dryRun: true \| false`                            | Only by application code: it is a write tool, so the transaction is writable and needs a read+write token. | Yes, with a key.                                                 | Re-send the snapshot, or a second tool.   | No.         |
| `prepare` stores a plan, `apply(planId)` commits it          | No: prepare writes the stored plan. Also adds expiry and clean-up of plans never applied.                  | Yes.                                                             | Yes.                                      | No.         |
| **`preview` (read) + `apply` (write) + `get_status` (read)** | **Yes, enforced by Postgres:** a read tool runs in `set transaction read only` (`callTool`, `withUser`).   | **Yes:** caller's key, unique per owner, checked under the lock. | **Yes:** by key, without re-sending rows. | **Chosen.** |

The pair is stateless between calls. `apply` re-sends the snapshot with the `previewDigest` that preview returned. The server re-plans under the lock and writes only when the plan is the one that was previewed; otherwise it writes nothing and answers `stale_preview` with the new plan (§6.3). That is the "bounded application of the same validated snapshot": the snapshot is checked against its digest, and the plan against what the caller saw.

The readback could have been folded into `get_import_status`, but that would put feed snapshots next to statement imports and blur exactly the line this design keeps (§9.1), so it is its own read tool. A read-only token can preview and read back; only `apply_bank_feed` needs read+write.

## 4. The contract

### 4.1 Tools

| Tool                   | Scope      | Annotations                                                                        | Server call (phase 2)         |
| ---------------------- | ---------- | ---------------------------------------------------------------------------------- | ----------------------------- |
| `preview_bank_feed`    | read       | readOnly, idempotent                                                               | `feeds.previewFeed`           |
| `apply_bank_feed`      | read_write | not readOnly, **idempotent** (same key returns the stored result), not destructive | `feeds.applyFeed`             |
| `get_bank_feed_status` | read       | readOnly, idempotent                                                               | `feeds.getFeed` / `listFeeds` |

The live JSON Schema is generated from the zod schemas in `packages/mcp/src/schemas.ts` (`z.toJSONSchema`, input side), so after phase 2 `tools/list` is authoritative. The schemas below are what phase 2 implements. All three objects are **strict**: unknown properties are refused (`invalid_input`), so no field outside this contract (an account number, a NIC, a credential) can reach Nett by accident.

### 4.2 Input: `preview_bank_feed`

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "preview_bank_feed input",
  "type": "object",
  "additionalProperties": false,
  "required": ["snapshotKey", "accountId", "source", "capturedAt", "coverage", "currency", "posted"],
  "properties": {
    "snapshotKey": {
      "type": "string",
      "minLength": 8,
      "maxLength": 128,
      "pattern": "^[A-Za-z0-9._:-]+$",
      "description": "Caller-chosen id of this snapshot, unique within the Nett workspace. Generate it once when the snapshot is captured (a UUID is ideal) and send it unchanged on every preview, apply and retry."
    },
    "accountId": {
      "type": "string",
      "pattern": "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$",
      "description": "Id of a Nett bank account or credit card place, from get_balances. Never a bank account number."
    },
    "source": {
      "type": "object",
      "additionalProperties": false,
      "required": ["label"],
      "properties": {
        "label": {
          "type": "string",
          "minLength": 2,
          "maxLength": 64,
          "pattern": "^[a-z0-9][a-z0-9._-]+$",
          "description": "Stable name of the feed, the same on every snapshot of this account, e.g. \"acme-feed\". At most 3 digits in a row, so it can never carry an account number."
        },
        "adapterVersion": {
          "type": "string",
          "minLength": 1,
          "maxLength": 32,
          "pattern": "^[A-Za-z0-9._+-]+$",
          "description": "Version of the caller's adapter, kept with the snapshot for diagnosis."
        }
      }
    },
    "capturedAt": {
      "type": "string",
      "format": "date-time",
      "description": "When the caller read the feed, ISO 8601 with an offset. Not in the future, and not before the end of coverage.to in the owner's time zone."
    },
    "coverage": {
      "type": "object",
      "additionalProperties": false,
      "required": ["from", "to", "completeness"],
      "properties": {
        "from": { "$ref": "#/$defs/date", "description": "First posting day the snapshot covers." },
        "to": {
          "$ref": "#/$defs/date",
          "description": "Last posting day it covers: today or earlier in the owner's time zone. At most 92 days after from."
        },
        "completeness": {
          "enum": ["complete", "partial", "unknown"],
          "description": "The caller's own statement. complete: every posted row from `from` to `to` (as of capturedAt) is in `posted`. partial: rows in the range are known to be missing; the snapshot is held. unknown: the caller cannot tell; rows are used, absence never is."
        }
      }
    },
    "currency": {
      "type": "string",
      "pattern": "^[A-Z]{3}$",
      "description": "ISO 4217. Must be the account's currency. Every amount and balance in the snapshot is in it."
    },
    "balances": {
      "type": "object",
      "additionalProperties": false,
      "description": "Evidence only: Nett checks the rows against them and never writes them as balances.",
      "properties": {
        "openingMinor": {
          "$ref": "#/$defs/balanceMinor",
          "description": "Ledger balance before the first posted row of coverage.from."
        },
        "closingMinor": {
          "$ref": "#/$defs/balanceMinor",
          "description": "Ledger balance after the last posted row of coverage.to (as of capturedAt when coverage.to is today)."
        },
        "availableMinor": {
          "$ref": "#/$defs/balanceMinor",
          "description": "Available balance at capturedAt (after holds, overdraft, etc.). Stored and shown, never checked."
        }
      }
    },
    "posted": {
      "type": "array",
      "maxItems": 1000,
      "description": "Posted rows in the order the bank posted them (oldest first). May be empty.",
      "items": { "$ref": "#/$defs/postedRow" }
    },
    "pendingHolds": {
      "type": "array",
      "maxItems": 200,
      "description": "Card authorisations not yet posted, at capturedAt. Evidence only: never matched, created or voided.",
      "items": { "$ref": "#/$defs/pendingHold" }
    }
  },
  "$defs": {
    "date": { "type": "string", "pattern": "^\\d{4}-\\d{2}-\\d{2}$" },
    "amountMinor": {
      "type": "integer",
      "minimum": -1000000000000,
      "maximum": 1000000000000,
      "not": { "const": 0 },
      "description": "Signed integer minor units: positive = money into the account, negative = money out of it. A card purchase is negative; a card payment is positive."
    },
    "balanceMinor": {
      "type": "integer",
      "minimum": -100000000000000,
      "maximum": 100000000000000,
      "description": "Integer minor units in Nett's sign: what the account holds; a card that is owed money is negative."
    },
    "postedRow": {
      "type": "object",
      "additionalProperties": false,
      "required": ["date", "amountMinor", "description"],
      "properties": {
        "date": { "$ref": "#/$defs/date", "description": "Posting date, inside coverage." },
        "valueDate": {
          "$ref": "#/$defs/date",
          "description": "Value date when the feed gives one, within 31 days of date."
        },
        "amountMinor": { "$ref": "#/$defs/amountMinor" },
        "balanceAfterMinor": {
          "$ref": "#/$defs/balanceMinor",
          "description": "Running ledger balance after this row. Send it on every row or on none, and do the same on every snapshot of the source."
        },
        "description": {
          "type": "string",
          "minLength": 1,
          "maxLength": 500,
          "description": "The bank's text for the row, as the feed shows it. Stored like a statement row's description; never logged."
        }
      }
    },
    "pendingHold": {
      "type": "object",
      "additionalProperties": false,
      "required": ["date", "amountMinor"],
      "properties": {
        "date": { "$ref": "#/$defs/date" },
        "amountMinor": { "$ref": "#/$defs/amountMinor" },
        "description": { "type": "string", "minLength": 1, "maxLength": 200 }
      }
    }
  }
}
```

### 4.3 Input: `apply_bank_feed`

The `preview_bank_feed` input, every property and rule the same, plus one required property:

```json
{
  "previewDigest": {
    "type": "string",
    "pattern": "^[0-9a-f]{64}$",
    "description": "previewDigest from the preview_bank_feed result for this same snapshot. Nett applies only that plan."
  }
}
```

### 4.4 Input: `get_bank_feed_status`

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "get_bank_feed_status input",
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "snapshotKey": { "type": "string", "minLength": 8, "maxLength": 128, "pattern": "^[A-Za-z0-9._:-]+$" },
    "snapshotId": {
      "type": "string",
      "pattern": "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
    },
    "accountId": {
      "type": "string",
      "pattern": "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$",
      "description": "List mode only: limit the list to one account."
    },
    "limit": { "type": "integer", "minimum": 1, "maximum": 50, "default": 10 }
  },
  "description": "snapshotKey or snapshotId (not both) reads one snapshot back. Neither lists recent snapshots, newest first."
}
```

### 4.5 Output

Every result is a JSON object (MCP structured content). As in every Nett tool, each Money object also carries `formatted` (added by `withFormattedMoney`).

`preview_bank_feed` and `apply_bank_feed` return `{ "feed": FeedResult }`. `get_bank_feed_status` returns `{ "feed": FeedResult }` for one snapshot, or `{ "feeds": FeedResult[], "accounts": AccountFeedView[] }` for a list (list items omit `rows`).

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "bank feed results",
  "$defs": {
    "money": {
      "type": "object",
      "required": ["minor", "currency", "formatted"],
      "properties": {
        "minor": { "type": "integer" },
        "currency": { "type": "string" },
        "formatted": { "type": "string" }
      }
    },
    "nullableMoney": { "oneOf": [{ "$ref": "#/$defs/money" }, { "type": "null" }] },
    "FeedResult": {
      "type": "object",
      "required": [
        "snapshotKey",
        "snapshotId",
        "status",
        "replayed",
        "digest",
        "previewDigest",
        "account",
        "source",
        "capturedAt",
        "coverage",
        "currency",
        "balances",
        "balanceCheck",
        "summary",
        "heldReasons",
        "heldReasonsOmitted",
        "statementVerifiedAsOf",
        "trackFrom",
        "createdAt"
      ],
      "properties": {
        "snapshotKey": { "type": "string" },
        "snapshotId": {
          "type": ["string", "null"],
          "description": "Null until a snapshot is stored (would_apply, would_hold, stale_preview)."
        },
        "status": {
          "enum": ["would_apply", "would_hold", "applied", "held", "stale_preview"],
          "description": "would_*: a preview of a key not yet stored. applied / held: stored. stale_preview: apply wrote nothing because the plan changed since the preview; this result is the new preview."
        },
        "replayed": {
          "type": "boolean",
          "description": "True when the key was already stored with this same snapshot: the stored result is returned and nothing new is written."
        },
        "digest": { "type": "string", "description": "sha256 of the canonical snapshot (§6.2)." },
        "previewDigest": {
          "type": "string",
          "description": "sha256 of the plan (§6.3). Send it to apply_bank_feed."
        },
        "account": {
          "type": "object",
          "required": ["id", "name"],
          "properties": { "id": { "type": "string" }, "name": { "type": "string" } }
        },
        "source": {
          "type": "object",
          "required": ["label", "adapterVersion"],
          "properties": { "label": { "type": "string" }, "adapterVersion": { "type": ["string", "null"] } }
        },
        "capturedAt": { "type": "string" },
        "coverage": {
          "type": "object",
          "required": ["from", "to", "completeness", "effectiveFrom"],
          "properties": {
            "from": { "type": "string" },
            "to": { "type": "string" },
            "completeness": { "enum": ["complete", "partial", "unknown"] },
            "effectiveFrom": {
              "type": ["string", "null"],
              "description": "First day Nett used rows from: after Track from and after the statement-verified period. Null when no day in the range is used."
            }
          }
        },
        "currency": { "type": "string" },
        "balances": {
          "type": "object",
          "required": ["opening", "closing", "available"],
          "properties": {
            "opening": { "$ref": "#/$defs/nullableMoney" },
            "closing": { "$ref": "#/$defs/nullableMoney" },
            "available": { "$ref": "#/$defs/nullableMoney" }
          }
        },
        "balanceCheck": {
          "type": "object",
          "required": ["status", "rowsChecked"],
          "properties": {
            "status": {
              "enum": ["ok", "not_possible", "failed"],
              "description": "not_possible: no running balances and not both opening and closing."
            },
            "rowsChecked": { "type": "integer" }
          }
        },
        "summary": {
          "type": "object",
          "required": [
            "rows",
            "beforeTrackFrom",
            "onStatement",
            "alreadyRecorded",
            "matched",
            "joined",
            "paired",
            "created",
            "held",
            "questionsRaised",
            "estimatesNotInFeed",
            "pendingHolds"
          ],
          "properties": {
            "rows": { "type": "integer" },
            "beforeTrackFrom": {
              "type": "integer",
              "description": "Rows dated before the first day Nett counts: left out."
            },
            "onStatement": {
              "type": "integer",
              "description": "Rows in the statement-verified period: an imported statement already has them."
            },
            "alreadyRecorded": { "type": "integer", "description": "Rows this source sent before: skipped." },
            "matched": {
              "type": "integer",
              "description": "Rows linked to an existing estimate on the account."
            },
            "joined": {
              "type": "integer",
              "description": "Rows linked to an entry waiting on Unassigned payment, which moves to the account."
            },
            "paired": {
              "type": "integer",
              "description": "Rows that completed an own transfer started from another account."
            },
            "created": { "type": "integer", "description": "Rows nothing represented: new estimates." },
            "held": { "type": "integer", "description": "Rows a hold reason names." },
            "questionsRaised": { "type": "integer" },
            "estimatesNotInFeed": {
              "type": "integer",
              "description": "Pending estimates on the account dated inside the used range that no row matched. Information only: a feed gap is not evidence that they never posted."
            },
            "pendingHolds": {
              "type": "object",
              "required": ["count", "total"],
              "properties": { "count": { "type": "integer" }, "total": { "$ref": "#/$defs/nullableMoney" } }
            }
          }
        },
        "rows": {
          "type": "array",
          "description": "Rows that change or explain something (matched, joined, paired, created, held), by their index in `posted`. The others are counted in summary.",
          "items": {
            "type": "object",
            "required": ["index", "date", "amount", "outcome", "transactionId", "mode"],
            "properties": {
              "index": { "type": "integer" },
              "date": { "type": "string" },
              "amount": { "$ref": "#/$defs/money" },
              "outcome": { "enum": ["matched", "joined", "paired", "created", "held"] },
              "transactionId": {
                "type": ["string", "null"],
                "description": "The estimate the row is linked to, or the one created. Null for held rows and for created rows in a preview."
              },
              "mode": {
                "enum": ["exact", "fx", null],
                "description": "matched / joined only: exact amount, or a foreign-currency estimate within tolerance."
              }
            }
          }
        },
        "heldReasons": { "type": "array", "maxItems": 20, "items": { "$ref": "#/$defs/HeldReason" } },
        "heldReasonsOmitted": { "type": "integer", "description": "Reasons beyond the first 20." },
        "statementVerifiedAsOf": {
          "type": ["string", "null"],
          "description": "The account's latest statement checkpoint ('Verified to the cent up to'). A feed never changes it."
        },
        "trackFrom": { "type": ["string", "null"] },
        "createdAt": { "type": "string" }
      }
    },
    "HeldReason": {
      "oneOf": [
        {
          "type": "object",
          "required": ["kind", "message"],
          "properties": { "kind": { "const": "partial_coverage" }, "message": { "type": "string" } }
        },
        {
          "type": "object",
          "required": ["kind", "message", "rowIndex", "expected", "printed", "difference"],
          "properties": {
            "kind": { "const": "balance_mismatch" },
            "message": { "type": "string" },
            "rowIndex": {
              "type": ["integer", "null"],
              "description": "Null when the closing balance is what does not add up."
            },
            "expected": { "$ref": "#/$defs/money" },
            "printed": { "$ref": "#/$defs/money" },
            "difference": { "$ref": "#/$defs/money" }
          }
        },
        {
          "type": "object",
          "required": ["kind", "message", "rowIndexes", "candidateTransactionIds"],
          "properties": {
            "kind": { "const": "ambiguous_match" },
            "message": { "type": "string" },
            "rowIndexes": { "type": "array", "items": { "type": "integer" } },
            "candidateTransactionIds": { "type": "array", "maxItems": 5, "items": { "type": "string" } }
          }
        },
        {
          "type": "object",
          "required": ["kind", "message", "rowIndex", "transactionId", "feedAmount", "estimateAmount"],
          "properties": {
            "kind": { "const": "amount_differs" },
            "message": { "type": "string" },
            "rowIndex": { "type": "integer" },
            "transactionId": { "type": "string" },
            "feedAmount": { "$ref": "#/$defs/money" },
            "estimateAmount": { "$ref": "#/$defs/money" }
          }
        },
        {
          "type": "object",
          "required": ["kind", "message", "rowIndex", "transactionId"],
          "properties": {
            "kind": { "enum": ["changed_row", "linked_entry_voided"] },
            "message": { "type": "string" },
            "rowIndex": { "type": "integer" },
            "transactionId": { "type": "string" }
          }
        },
        {
          "type": "object",
          "required": ["kind", "message", "count", "dates"],
          "properties": {
            "kind": { "const": "recorded_row_missing" },
            "message": { "type": "string" },
            "count": { "type": "integer" },
            "dates": { "type": "array", "maxItems": 10, "items": { "type": "string" } }
          }
        },
        {
          "type": "object",
          "required": ["kind", "message", "trackFrom"],
          "properties": {
            "kind": { "const": "before_track_from" },
            "message": { "type": "string" },
            "trackFrom": { "type": "string" }
          }
        }
      ]
    },
    "AccountFeedView": {
      "type": "object",
      "required": ["account", "statementVerifiedAsOf", "sources"],
      "properties": {
        "account": {
          "type": "object",
          "required": ["id", "name"],
          "properties": { "id": { "type": "string" }, "name": { "type": "string" } }
        },
        "statementVerifiedAsOf": { "type": ["string", "null"] },
        "sources": {
          "type": "array",
          "items": {
            "type": "object",
            "required": ["label", "lastCapturedAt", "lastStatus", "seenCompleteTo"],
            "properties": {
              "label": { "type": "string" },
              "lastCapturedAt": { "type": "string" },
              "lastStatus": { "enum": ["applied", "held"] },
              "seenCompleteTo": {
                "type": ["string", "null"],
                "description": "Latest coverage.to of an applied complete snapshot from this source. Feed evidence, not verification."
              }
            }
          }
        }
      }
    }
  }
}
```

Hold messages name dates, amounts and row indexes, never a row's description.

### 4.6 Errors

Errors are MCP tool errors, `Error (<code>): <message>`, as for every Nett tool. A status is an outcome; an error means the call was wrong or could not run.

| Code                | When                                                                                                                                                    | Caller's move                                          |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `invalid_input`     | Schema or rule violation (§5.6), a payload over 1 MiB, or a currency that is not the account's. Nothing stored, key not used.                           | Fix the snapshot. Do not retry as is.                  |
| `not_found`         | `accountId` is not a bank account or card of this owner (another owner's id looks exactly like a missing one). Status: no snapshot with that key or id. | Status: see §6.4.                                      |
| `conflict`          | `snapshotKey` is already stored with a different snapshot (digest differs). Nothing written.                                                            | A bug in the caller: a key names one snapshot forever. |
| `permission_denied` | `apply_bank_feed` with a read-only token (refused before it runs, audited `denied`).                                                                    | Ask the owner for a read+write token.                  |
| `rate_limited`      | More than 96 stored snapshots for the account in the owner's day.                                                                                       | Snapshot less often.                                   |
| `internal`          | Anything unexpected, including a timeout. The outcome of an apply is then unknown.                                                                      | Read back by key (§6.4).                               |

### 4.7 Example (synthetic)

```json
{
  "snapshotKey": "4b8f0c2e-7d1a-4e5b-9c3f-1a2b3c4d5e6f",
  "accountId": "6f1c2a9e-3b7d-4c55-9a10-2d8e4b7f0c31",
  "source": { "label": "acme-feed", "adapterVersion": "0.1.0" },
  "capturedAt": "2026-12-03T21:15:00+05:30",
  "coverage": { "from": "2026-12-01", "to": "2026-12-03", "completeness": "complete" },
  "currency": "LKR",
  "balances": { "openingMinor": 25000000, "closingMinor": 24622500, "availableMinor": 24497500 },
  "posted": [
    {
      "date": "2026-12-01",
      "amountMinor": -85000,
      "balanceAfterMinor": 24915000,
      "description": "POS DEMO KOTTU HOUSE"
    },
    {
      "date": "2026-12-02",
      "amountMinor": -50000,
      "balanceAfterMinor": 24865000,
      "description": "POS CITY BUS PASS"
    },
    {
      "date": "2026-12-02",
      "amountMinor": -50000,
      "balanceAfterMinor": 24815000,
      "description": "POS CITY BUS PASS"
    },
    {
      "date": "2026-12-03",
      "amountMinor": -2500,
      "balanceAfterMinor": 24812500,
      "description": "SMS ALERT CHARGES"
    },
    {
      "date": "2026-12-03",
      "amountMinor": -190000,
      "balanceAfterMinor": 24622500,
      "description": "ONLINE TRF DEMO UTILITY"
    }
  ],
  "pendingHolds": [{ "date": "2026-12-03", "amountMinor": -125000, "description": "AUTH DEMO GROCER" }]
}
```

With one SMS estimate of Rs 850.00 at the kottu house on 1 Dec in the ledger, the preview is `would_apply`: row 0 `matched` (exact) to that estimate, rows 1 and 2 `created` (two real bus passes, kept apart by their balances), row 3 `created` (a fee, if the account's bank plug-in classifies it so, else a question), row 4 `created`. `balanceCheck.status` is `ok` with 5 rows checked; the hold of Rs 1,250.00 is counted in `summary.pendingHolds` and changes nothing.

## 5. Snapshot semantics

### 5.1 Signs and balances

Amounts and balances use Nett's sign convention (ARCHITECTURE §3.3): positive is money into the account, negative is money out; a credit card that is owed money has a negative balance. The adapter converts. Balances are **evidence**: Nett checks the rows against them (§8.1) and reports them, and never writes an opening balance, an adjustment or a starting balance from them.

### 5.2 Posted rows, holds and available balance

- **Posted rows** are the only rows that touch the ledger.
- **Pending holds** (authorisations not yet posted) are stored with the snapshot, counted and totalled, and nothing else. They are never matched, created or used to void or confirm an estimate. A hold can still change amount (FX, tips) or be released, so it is not a bank row yet.
- **Available balance** is stored and shown, never checked: banks compute it with overdraft limits and holds in different ways.

### 5.3 Completeness

| `completeness` | Rows used                                                | Absence used                                                               |
| -------------- | -------------------------------------------------------- | -------------------------------------------------------------------------- |
| `complete`     | Yes.                                                     | Only to hold: a row this source sent before, in range, now missing (§8.3). |
| `partial`      | No: the whole snapshot is **held** (`partial_coverage`). | No.                                                                        |
| `unknown`      | Yes.                                                     | Never. It stays unknown: no seen-to date, no missing-row check.            |

A gap is never evidence that a pending estimate did not post: no completeness value makes Nett void, flag `never_posted`, or ask about an estimate the feed did not show. `estimatesNotInFeed` only counts them.

Holding `partial` follows the owner's words (hold on partial coverage). The cost is that a caller that hit a page limit gets nothing applied until it re-reads the full range. See Q2.

### 5.4 Track from (D-057)

Rows dated before `profiles.track_from` are left out (`beforeTrackFrom`), as a statement's are. The balance check (§8.1) still runs over every row first, so a broken row before the start still holds the snapshot. A snapshot whose `coverage.to` is before the start is held `before_track_from` with nothing applied. Questions about rows before the start are never raised (`persistQuestion` already refuses them).

### 5.5 The statement-verified period

Let `asOf` be the account's latest checkpoint ("Verified to the cent up to"). The statement is the truth up to it:

- rows dated **before** `asOf` are `onStatement`: skipped, never compared, never created;
- rows dated **on** `asOf` are first paired with that day's `statement_rows` of the account, by exact amount and, when both sides carry one, the running balance; in file order when several look alike. Paired rows are `onStatement`. The rest (rows posted after the statement was exported) go on to §8;
- rows dated after `asOf` go on to §8.

`effectiveFrom` = the first day after both cuts, inside the coverage.

### 5.6 Validation (`invalid_input`, nothing stored)

- Calendar-valid dates; `from ≤ to`; `to − from ≤ 92` days; every date today or earlier in the owner's time zone (`pastEntryDate`, D-071): rows, holds and `coverage.to`.
- `capturedAt` is a valid instant, not more than 5 minutes ahead of the server clock (skew), its date in the owner's zone is on or after `coverage.to`, and it is less than 92 days old.
- Every posted row's `date` lies in `[from, to]`; `valueDate` within 31 days of `date`.
- `balanceAfterMinor` on every posted row or on none.
- `currency` equals the account's currency.
- The account is the owner's (read through RLS: `not_found` otherwise), not archived, and of kind `bank` or `credit_card`.
- `source.label` has no run of 4 or more digits.
- Descriptions are trimmed, must not be empty after trimming, and must not contain control characters. Sums of amounts and balances stay safe integers.
- The serialised arguments are at most 1 MiB (the MCP endpoint itself accepts 8 MiB).

## 6. Idempotency and readback

### 6.1 Who supplies what

| Value           | Who                                 | Purpose                                                                     |
| --------------- | ----------------------------------- | --------------------------------------------------------------------------- |
| `snapshotKey`   | Caller, once per captured snapshot  | Idempotency: one key, one snapshot, applied at most once. Unique per owner. |
| `digest`        | Server, from the canonical snapshot | Detects a key re-used for different content (`conflict`).                   |
| `previewDigest` | Server, from the plan               | Apply writes only the plan the caller previewed.                            |
| Row fingerprint | Server, per posted row (§7)         | Overlapping snapshots, and new keys for old rows, never add a row twice.    |

The key protects retries; the fingerprints protect overlap. Either alone is enough for its own case, and they do not depend on each other: the same rows sent again under a new key are all `alreadyRecorded`.

### 6.2 `digest`

`sha256` (hex) of the UTF-8 JSON array below, after validation and normalisation:

```
["nett-feed-v1", accountId (lower case), source.label, source.adapterVersion ?? null,
 capturedAt (UTC, to the second, "YYYY-MM-DDTHH:MM:SSZ"), from, to, completeness, currency,
 openingMinor ?? null, closingMinor ?? null, availableMinor ?? null,
 [[date, valueDate ?? null, amountMinor, balanceAfterMinor ?? null, description], ...posted in order],
 [[date, amountMinor, description ?? null], ...pendingHolds in order]]
```

Descriptions are NFC-normalised, trimmed, and runs of whitespace collapsed to one space (what Nett stores). The caller never needs to compute it.

### 6.3 `previewDigest`

`sha256` of `["nett-feed-plan-v1", digest, status, decisions, holds]`, where `decisions` lists, in row order, every row's `[index, outcome, existingTransactionId ?? null, lineId ?? null, mode ?? null]` (a created row has no existing ids) and `holds` lists each held reason's kind, row indexes and candidate ids. It covers every decision that touches money or an existing transaction. It does not cover how a new estimate is categorised: a rule added between preview and apply files the new estimate by that rule, which is what a later statement would do too.

### 6.4 Apply: one transaction, in this order

1. Validate the input, normalise, compute `digest` (outside the database).
2. `audited(…, 'mcp.apply_bank_feed')` opens one RLS-scoped transaction (`withUser`).
3. Read the account through RLS (`not_found` if it is not the owner's bank account or card).
4. `lockPlace(ctx, 'import', accountId)`: the statement import's per-place lock, so feeds and statement imports on one account never interleave.
5. Look the key up. Found with the same `digest`: return the stored result with `replayed: true`, write nothing. Found with another digest: `conflict`.
6. Count today's stored snapshots for the account: over 96, `rate_limited`.
7. Load the inputs (§8): profile, places, checkpoint, that day's statement rows, this account's recorded feed rows in range, and the pending candidates through `loadPendingLines` **with** its row locks (parity: `order by t.id for update of t`).
8. Plan (pure, `core/reconcile`). Compute `previewDigest`. Different from the one sent: write nothing, return `stale_preview` with the new plan. The key is not used up.
9. Insert the `feed_snapshots` row (`on conflict (owner_id, snapshot_key) do nothing`; a conflict here can only be the same key on another account, so it re-reads and answers `conflict`). A held plan stops here: the snapshot is stored `held`, the ledger is untouched.
10. Write the plan: `feed_rows`, new transactions and lines (pending), evidence, links, joins and pairings, questions (through `persistQuestion`, so nothing before Track from is asked and history older than 14 days does not push, as `importMayPush`), notifications through the outbox. Then `afterPosted` on every transaction touched (planning hooks: payday detection, as for SMS).
11. Commit. The audit row is written after it (`audited`).

Everything that changes state is inside the one transaction; nothing is uploaded or sent outside it. A failure at any step rolls everything back, the key included.

**Readback after a timeout** (the response was lost, so the outcome is unknown):

1. `get_bank_feed_status({ snapshotKey })`.
2. Found: that is the outcome (`applied` or `held`). Done.
3. `not_found`: the apply did not commit, or is still committing. Read once more after 20 seconds (statement time is capped at 15 s, D-061). Still `not_found`: it did not commit. Apply again with the same key and `previewDigest` (or preview again first if time has passed).

A blind replay of the same apply is harmless as well: step 5 runs under the place lock, so a replay racing a slow original waits for it and then returns its stored result. The readback is still the documented route, because it costs nothing and answers without re-sending rows.

`preview_bank_feed` for a key already stored also returns the stored result (`replayed: true`) instead of re-planning, or `conflict` when the content differs.

### 6.5 Locks and concurrency (and the parity branch)

| Path                       | Locks, in order                                                                                 |
| -------------------------- | ----------------------------------------------------------------------------------------------- |
| Statement import (today)   | `nett.import:<place>` advisory → (parity) candidate transactions `for update`, in id order      |
| **Feed apply**             | **the same two, in the same order**; never a cash-count lock                                    |
| Feed preview               | none: read-only transaction, candidates read **without** `for update`                           |
| SMS ingest (today)         | `nett.sms:<owner>:<sender>:<text>` advisory → (parity) join candidates `for update`             |
| SMS ingest (proposed, §13) | text lock → `nett.import:<place>` **shared** (`pg_advisory_xact_lock_shared`) → join candidates |
| Undo (parity)              | the transaction row `for update` → `nett.cash_count:<place>` for its cash places                |

No path takes a lock that another path takes earlier in its own order, so there is no cycle: feed apply and statement import never take the cash-count lock, and Undo never takes the import lock.

Consequences for `build/parity-entries`:

- `loadPendingLines` needs a `lock: boolean` option (default `true`). Preview passes `false`; `SELECT … FOR UPDATE` errors in a read-only transaction.
- Undo's "anything touched it" check (`undo-check.ts`, which refuses on `sms` and `statement_row` evidence) must also refuse on `feed_row` evidence: the bank's feed saw it.
- Feed apply writes to clearing-line transactions when it pairs an own transfer (§8.5). Statement import does the same through `loadClearing`, which the parity change does not lock. Phase 2 locks the clearing candidates it will write (`for update`, id order, after the pending lines), or the parity branch does it for both; to agree at review.

Phase 2 builds on main after `build/parity-entries` merges, or on top of it.

Concurrent callers, case by case:

- **Same key, same account, at once:** the second waits on the place lock, then finds the key: `replayed`.
- **Same key, different accounts:** different place locks; the second insert waits on the unique index, then finds the first's row: `conflict`.
- **Different keys, overlapping rows, one account:** serialised by the place lock; the second sees the first's `feed_rows` (READ COMMITTED) and skips them as `alreadyRecorded`.
- **Feed apply and statement import on one account:** serialised; whichever is second sees what the first committed. A statement after a feed matches the feed's estimates; a feed after a statement skips the verified period.
- **Feed apply and an SMS for the same payment:** with the proposed shared lock, one waits for the other. SMS first: the feed matches its estimate. Feed first: the SMS joins the feed's estimate (§13). Without the lock change the race window is the length of one apply; a duplicate pending estimate would then be caught by the next statement's never-posted check, with a question.

## 7. Row identity

```
fingerprint = sha256(accountId ‖ source.label ‖ date ‖ amountMinor ‖ (balanceAfterMinor ?? '') ‖ normalizePattern(description) ‖ occurrence)
```

(`‖` = U+001F; `normalizePattern` = trim, upper case, single spaces; `occurrence` = how many earlier rows **in this snapshot** have the same tuple.) It is `rowFingerprintSources` with the source label added, stored in `feed_rows` with `unique (account_id, fingerprint)`.

- **Overlap and replay:** a row whose fingerprint is stored is `alreadyRecorded`.
- **Equal-looking legitimate rows are never collapsed.** With running balances they differ by balance. Without, the occurrence index keeps them apart: two identical bus passes on one day are occurrences 0 and 1. The tuple includes the date, so occurrences count per day and do not depend on the snapshot's window.
- **Never more rows than any one snapshot saw.** For each tuple, Nett records the most occurrences any snapshot showed, never the sum. A snapshot that misses an earlier twin can only under-count, and the next snapshot that shows both adds the missing one. It never over-counts.
- **Source-aware.** The label is part of the identity, so two sources never collide on a fingerprint. The same bank row from a second source is not a duplicate either: its row is new to that source, so it goes to matching, where it finds the first source's estimate (§8.4).
- **A source that changes its shape** (drops balances, rewrites a description, or reprints running balances after a back-dated posting) produces new fingerprints. That never adds a row: the old row's estimate is still claimed by the old row, and §8.3 holds the snapshot. This is why the schema asks for balances on every row or none, every time.

## 8. Matching and hold rules

The planner is pure (`core/reconcile/feed-*.ts`). It runs these passes in order. **Any hold holds the whole snapshot** (the owner's "hold the whole affected batch"; see Q1 for a finer unit), and preview reports every reason it found, not only the first.

### 8.1 Arithmetic and balance continuity (whole snapshot)

Over every posted row, before any cut:

- running balances: the first printed balance seeds the chain unless `openingMinor` is given (then the opening seeds it); each later row must print `previous + amountMinor`;
- `openingMinor` and `closingMinor` both given: `opening + Σ amounts = closing`;
- `closingMinor` and running balances both given: the last row's balance equals the closing.

First failure → `balance_mismatch` (the row, expected, printed, difference). A missing page in a `complete` snapshot shows up here when balances are present. `balanceCheck.status` is `not_possible` when nothing can be checked (no balances): the rows are still used.

### 8.2 Coverage

`partial` → `partial_coverage`. `coverage.to` before Track from → `before_track_from`.

### 8.3 Already recorded, and rows that changed

Rows in the used range (§5.4, §5.5) whose fingerprint is stored are `alreadyRecorded`. Then:

- **`linked_entry_voided`:** a recorded row whose transaction has since been voided (for example a cancellation SMS voided the estimate the feed saw post). The feed says it posted and the ledger says it never happened: a person decides.
- **`recorded_row_missing`** (complete snapshots only): a row this source recorded earlier, dated in the used range, is not in this snapshot. Posted rows do not disappear, so the source changed it.
- **`changed_row`:** a new row whose best candidate (§8.4) is an estimate already claimed by an earlier row of **this** source, dated inside the used range but not in this snapshot. It is probably that row with changed text or balance; adding it would duplicate it. This holds even for `unknown` completeness, where the earlier row might only have been left out: a false hold costs a review, a wrong guess costs a duplicate.

### 8.4 Estimates (the cautious match)

**Candidates** for a new row: pending lines of live estimates (`state <> 'void'`, the parity loader), on the account or on Unassigned payment, dated from 6 days before the earliest row date or value date to 1 day after the latest, excluding typed starting balances (as the statement import does). An estimate already claimed by a row of **this** source is excluded when that row explains it: the row is in this snapshot, or dated outside its used range. It stays a candidate only when its row is dated inside the used range and missing from this snapshot, and then matching it is `changed_row` (§8.3), never a link. Estimates claimed by another source stay ordinary candidates: that is how a second source's copy of a row finds the first source's estimate.

An **edge** (row r, line l) exists when the currency is the account's, the sign is the same, the row's date (or value date) is in `[P−1, P+6]` of the line's date P (`MATCH_WINDOW`, D-008), and:

- `exact`: the amounts are equal; or
- `fx`: the estimate is a foreign-currency one, within ±5 %, merchant similarity ≥ 0.6 (`FX_TOLERANCE_PERCENT`, `FX_MIN_SIMILARITY`).

**Cost** of an edge, compared in order: mode (`exact` before `fx`), date distance in days, similarity tier of the row's description against the estimate's merchant or description (≥ 0.8, ≥ 0.5, below).

**Twins.** Two rows are twins when date, value date, amount and normalised description are equal (balance aside). Two lines are twins when date, amount, currency, merchant, normalised description, source, place and original (FX) amount are all equal. Twins are interchangeable: whichever is paired with whichever, the ledger ends up the same.

**The rule.** A row r and a line l are paired when l is r's cheapest candidate and r is l's cheapest candidate, **and every other candidate at that same cost is a twin** (of l on r's side, of r on l's side). Twin groups pair in a fixed order (rows by index; lines by date, creation time, id) up to the smaller group's size. Paired rows and lines leave, the rule runs again on what is left, and it stops when a round pairs nothing.

Then, for each new row still unpaired:

- it has no candidates left: it goes on (§8.5);
- it still has candidates: **`ambiguous_match`** (row indexes, up to 5 candidate ids). It is not guessed;
- it has no exact or FX candidate, but a pending estimate on the account has the same sign, a nearly equal merchant (≥ 0.8) and an amount within 10 % in the window (`MISMATCH_*`): **`amount_differs`**. A statement may replace an estimate's amount (and asks); a feed never does, and adding the row beside it would double count.

A connected group of more than 40 rows or lines that compete with each other holds as `ambiguous_match` ("too many look-alike payments"), which also bounds the work.

What this means in practice:

| Case                                                                                                         | Result                                             |
| ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------- |
| One SMS estimate Rs 1,250.00 on 1 Dec; one row Rs 1,250.00 on 2 Dec                                          | matched                                            |
| Daily bus fare Rs 100.00: estimates on 1, 2, 3 Dec; rows on 1, 2, 3 Dec                                      | each row matches its own day (cost 0 beats cost 1) |
| Two identical coffees, two identical SMS estimates, same day                                                 | twins: both matched                                |
| Two identical coffees, one SMS estimate                                                                      | one matched, one created                           |
| One row Rs 500.00 on 2 Dec; estimates "DEMO TAXI" on 1 Dec and "DEMO MART" on 3 Dec (row text names neither) | equal cost, not twins: `ambiguous_match`           |
| Same, but the row reads "POS DEMO TAXI"                                                                      | similarity breaks the tie: matched to DEMO TAXI    |
| SMS said Rs 1,000.00 at a merchant; the row is Rs 1,050.00 there                                             | `amount_differs`                                   |

**What a match does:** inserts the `feed_rows` row and `evidence(role 'feed_row')` on the estimate; an entry on Unassigned payment moves to the account (`joined`, as the SMS and statement paths already do). Nothing else: the line stays `pending`, the transaction stays `estimated` (or `needs_review`), amounts are not replaced (an FX estimate keeps its estimate until the statement; no rate is learned), no question is closed, `posted_date` stays empty.

### 8.5 Own transfers

A new row left over from §8.4 whose counterpart is a pending clearing line from another own account (`in_transit` / `unidentified`, same amount, ±3 days, `tryPair`'s rule) is `paired`: the clearing line becomes this account's pending line, and the open question on it is auto-resolved (as for SMS and statements). Unlike `tryPair`, the best candidate must be unique up to twins; a tie holds as `ambiguous_match`.

### 8.6 New estimates

Every row left is `created` through the statement planner's row creator (`createForRow`: rules, shared-bill templates, merchant history, then the bank plug-in's `classifyRow` built-ins: fees, interest, tax, ATM with folded fees, cash deposits, refunds linked `refund_of`, payee aliases, transfers to own accounts), so a row is filed the way its statement row would be. `classifyRow` is used when the account's bank has a plug-in and is pure and total, so an unfamiliar description is simply `unknown`; a bank without a plug-in uses `unknown` throughout. Pairing already ran in §8.5 with its uniqueness rule, so the creator gets no clearing lines and never pairs on its own. The plan is then turned into estimates by one transform:

| Statement row creation                              | Feed estimate                                                                     |
| --------------------------------------------------- | --------------------------------------------------------------------------------- |
| `state 'confirmed'`, source statement               | `state 'estimated'`, source `feed`                                                |
| account line `cleared` by its row                   | account line `pending`, `evidence(role 'feed_row')`                               |
| `posted_date` = row date                            | `posted_date` empty (only a statement sets it)                                    |
| new wallet places created                           | existing wallets only; a row naming an unknown wallet is filed as a card purchase |
| opening plug, checkpoint, never-posted, FX learning | none                                                                              |

When the statement comes, a feed estimate is an ordinary pending estimate: step 7 matches and clears it, and an unmatched one in the never-posted window gets the never-posted question. That question is the backstop if a feed ever sent a row the bank does not have.

### 8.7 What a feed never does

Clear or open a line; write `statement_imports`, `statement_rows` or `checkpoints`; set `confirmed`; void anything; flag `never_posted`; change a line amount; write an opening balance or adjustment from a balance; create a place; learn an FX rate; close a question other than the pairing's auto-resolve; touch another account.

## 9. Feed evidence versus statement verification

### 9.1 Side by side

|                   | Statement import                                     | Bank feed                                                             |
| ----------------- | ---------------------------------------------------- | --------------------------------------------------------------------- |
| Who vouches       | the bank's own export, parsed by a plug-in           | a caller, about rows it read elsewhere                                |
| Matched estimate  | line `cleared`, transaction `confirmed`              | evidence only; still `pending` / `estimated`                          |
| Unrepresented row | `confirmed` transaction, cleared line                | `estimated` transaction (source `feed`), pending line                 |
| Balance           | closing re-checked in SQL; checkpoint written        | checked within the snapshot; never written                            |
| Account shows     | "Verified to the cent up to <asOf>"                  | unchanged; `seenCompleteTo` per source in `get_bank_feed_status` only |
| Missing estimates | never-posted question after the grace period         | counted (`estimatesNotInFeed`), nothing else                          |
| Stored            | `statement_imports`, `statement_rows`, original file | `feed_snapshots`, `feed_rows`; no file                                |

### 9.2 Migration sketch (additive; `2026120?xxxxxx_bank_feed.sql`, timestamp assigned at review)

```sql
-- Rows a caller's bank feed reported, kept apart from statements (docs/design/bank-feed.md).
alter type nett.txn_source add value if not exists 'feed';  -- not used elsewhere in this file

create table nett.feed_snapshots (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  account_id uuid not null,
  snapshot_key text not null check (snapshot_key ~ '^[A-Za-z0-9._:-]{8,128}$'),
  digest text not null check (digest ~ '^[0-9a-f]{64}$'),
  preview_digest text not null check (preview_digest ~ '^[0-9a-f]{64}$'),
  source_label text not null check (source_label ~ '^[a-z0-9][a-z0-9._-]{1,63}$' and source_label !~ '[0-9]{4}'),
  adapter_version text check (adapter_version ~ '^[A-Za-z0-9._+-]{1,32}$'),
  captured_at timestamptz not null,
  covered_from date not null,
  covered_to date not null,
  completeness text not null check (completeness in ('complete', 'partial', 'unknown')),
  currency char(3) not null,
  opening_minor bigint,
  closing_minor bigint,
  available_minor bigint,
  row_count integer not null check (row_count between 0 and 1000),
  status text not null check (status in ('applied', 'held')),
  held_reasons jsonb not null default '[]'::jsonb,   -- FeedHeldReason[], at most 20; no descriptions
  summary jsonb not null default '{}'::jsonb,        -- FeedSummary counts
  rows jsonb not null default '[]'::jsonb,           -- outcomes of rows that changed or were held; no text
  pending_holds jsonb not null default '[]'::jsonb,  -- evidence only, at most 200
  created_at timestamptz not null default now(),
  unique (owner_id, id),
  unique (owner_id, snapshot_key),
  foreign key (owner_id, account_id) references nett.accounts (owner_id, id),
  check (covered_from <= covered_to)
);
create index feed_snapshots_account_idx on nett.feed_snapshots (account_id, created_at desc);

-- One row per bank row a source reported, recorded once (by fingerprint), never changed.
create table nett.feed_rows (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  snapshot_id uuid not null,               -- the snapshot that first recorded it
  account_id uuid not null,
  source_label text not null,
  fingerprint text not null,               -- docs/design/bank-feed.md §7
  posted_date date not null,
  value_date date,
  description text not null,
  amount_minor bigint not null check (amount_minor <> 0),
  balance_minor bigint,
  outcome text not null check (outcome in ('matched', 'joined', 'paired', 'created')),
  transaction_id uuid not null,            -- the estimate it is linked to, or created
  created_at timestamptz not null default now(),
  unique (owner_id, id),
  unique (account_id, fingerprint),
  foreign key (owner_id, snapshot_id) references nett.feed_snapshots (owner_id, id),
  foreign key (owner_id, account_id) references nett.accounts (owner_id, id),
  foreign key (owner_id, transaction_id) references nett.transactions (owner_id, id)
);
create index feed_rows_source_date_idx on nett.feed_rows (account_id, source_label, posted_date);
create index feed_rows_txn_idx on nett.feed_rows (transaction_id);

-- Evidence can point at a feed row. Constraint names below are the generated ones; verify in phase 2.
alter table nett.evidence add column feed_row_id uuid;
alter table nett.evidence add foreign key (owner_id, feed_row_id) references nett.feed_rows (owner_id, id);
alter table nett.evidence drop constraint evidence_role_check;
alter table nett.evidence add constraint evidence_role_check
  check (role in ('sms', 'statement_row', 'receipt', 'manual', 'agent', 'feed_row'));
alter table nett.evidence drop constraint evidence_check;
alter table nett.evidence add constraint evidence_source_check
  check (original_id is not null or statement_row_id is not null or feed_row_id is not null or role in ('manual', 'agent'));
alter table nett.evidence add constraint evidence_feed_row_role check ((role = 'feed_row') = (feed_row_id is not null));
create unique index evidence_feed_row_uq on nett.evidence (feed_row_id) where feed_row_id is not null;

-- Owner-only and insert-only for app code, like statement_imports and statement_rows.
alter table nett.feed_snapshots enable row level security;
alter table nett.feed_snapshots force row level security;
create policy owner_select on nett.feed_snapshots for select to authenticated using (owner_id = (select auth.uid()));
create policy owner_insert on nett.feed_snapshots for insert to authenticated with check (owner_id = (select auth.uid()));
grant select, insert on nett.feed_snapshots to authenticated;
alter table nett.feed_rows enable row level security;
alter table nett.feed_rows force row level security;
create policy owner_select on nett.feed_rows for select to authenticated using (owner_id = (select auth.uid()));
create policy owner_insert on nett.feed_rows for insert to authenticated with check (owner_id = (select auth.uid()));
grant select, insert on nett.feed_rows to authenticated;
```

Nothing existing is altered except `evidence` (a column and two widened checks) and one enum value. `statement_imports`, `statement_rows`, `checkpoints`, `ledger_lines` and their guards are untouched. Start over wipes both new tables (they are not in `workspace_kept_tables()`); `WORKSPACE_TABLES` classifies them as wiped, and the classification test enforces it.

### 9.3 Contract additions (for ARCHITECTURE.md, web and the iPhone app)

Nothing is removed or renamed.

- `TxnSource` gains `'feed'` (`TXN_SOURCES`). Shipped iPhone builds decode it as `.unknown("feed")`.
- `EvidenceView.role` gains `'feed_row'` with `feedRow?: { source: string; date: string; valueDate: string | null; description: string; amount: Money; balance: Money | null; capturedAt: string }`. Shipped iPhone builds show it as `Content.other`.
- New `contracts-feed.ts` (contracts.ts is at its line limit): `FeedSnapshotInput`, `FeedResult`, `FeedHeldReason`, `FeedSummary`, `AccountFeedView`.
- `AccountVerification` is unchanged: no feed date sits next to "Verified to the cent". Showing feed evidence in the apps is Q5.

## 10. Limits

| Limit                                | Value                                         | Why                                                                   |
| ------------------------------------ | --------------------------------------------- | --------------------------------------------------------------------- |
| Posted rows per snapshot             | 1,000                                         | One apply stays well inside the 15 s statement limit.                 |
| Pending holds per snapshot           | 200                                           |                                                                       |
| Description                          | 500 chars (row), 200 (hold)                   | Same as statement rows.                                               |
| Serialised arguments                 | 1 MiB                                         | Schema bounds keep a full snapshot near 0.7 MiB.                      |
| Coverage                             | 92 days                                       | A quarter; bounds the candidate window.                               |
| `capturedAt`                         | ≤ now + 5 min; ≥ `coverage.to`; < 92 days old |                                                                       |
| Amounts / balances                   | ±10¹² / ±10¹⁴ minor units, safe integers      |                                                                       |
| Look-alike group                     | 40 rows or lines                              | Bounds matching; larger is held, not guessed.                         |
| Stored snapshots per account per day | 96 (owner's day)                              | Every 15 minutes at most; bounds storage (`rate_limited`).            |
| Time                                 | one transaction, `statement_timeout` 15 s     | Over it, everything rolls back; read back, then send a smaller range. |

Storage: a stored snapshot keeps counts and only the rows that changed something, so a snapshot that changes nothing is about 1 KB. `feed_rows` holds each bank row once per source.

## 11. Audit and privacy

- Every call goes through `callTool` → `audited`: `mcp.preview_bank_feed`, `mcp.apply_bank_feed`, `mcp.get_bank_feed_status`, outcome `ok` / `denied` / `error`. Apply's target is `feed_snapshot` / its id. Its detail is counts only: `{ rows, created, matched, joined, paired, alreadyRecorded, onStatement, held, status, replayed, completeness, coverageDays }`. Never descriptions, amounts, balances, the source label or the key.
- Invalid input and read-only denials are audited before anything runs (existing path), with no detail beyond the error code.
- The trail of every ledger change: `feed_rows` (source, snapshot, the row as reported) → `evidence` (`feed_row`) → the transaction. SMS evidence on a matched estimate is kept; nothing is replaced.
- No field for a bank account number, NIC, IAC, credential or URL exists, and strict schemas refuse extra properties. The source label cannot hold four digits in a row.
- Row descriptions are stored in `feed_rows` (as `statement_rows` stores them) and shown in the owner's transaction detail. They never appear in logs, audit rows, hold messages or error messages. Error messages never echo input values.
- Preview runs read-only, enforced by Postgres. Every path reads through RLS; another owner's account id or key is `not_found`, never a different message. Keys are unique per owner, so one owner's key can never collide with or reveal another's.

## 12. Test plan (regression-first)

Each test is written first and fails before the code exists. Pure planner tests go in `packages/core/test/reconcile/feed-*.test.ts`; use-case tests against Postgres in `packages/server/test/db/engine/feed-*.test.ts`; tool contracts in `packages/mcp/test/`. Every DB test file makes its own users (`createTestUser`), uses synthetic rows only, injects time (`now`), and passes under two shuffle seeds (`--sequence.seed`).

| #   | Acceptance item                  | Layer     | Test                                                                                                                                                                                                                                                                                                                                                                   |
| --- | -------------------------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Replay                           | core + DB | Apply, then apply the same snapshot and key: `replayed`, no new rows, transactions, evidence or questions. Same rows under a new key: `applied`, every row `alreadyRecorded`, ledger unchanged.                                                                                                                                                                        |
| 2   | Overlapping snapshots            | core + DB | A covers 1–10 Dec, B covers 5–15 Dec: only B's rows after A are new. Property test: random rows split into random overlapping complete windows, applied in random order, give the same `feed_rows` and transactions as one snapshot of the union.                                                                                                                      |
| 3   | Equal-looking legitimate rows    | core + DB | Two identical rows on one day, with balances and without: two estimates. A later snapshot with three: one more. A snapshot showing only one of them: none removed, none added.                                                                                                                                                                                         |
| 4   | Ambiguous matches                | core + DB | One row, two non-twin estimates at equal cost: `ambiguous_match`, nothing written. Two twin estimates: matched. Daily repeated amounts: each to its own day. Group of 41 look-alikes: held.                                                                                                                                                                            |
| 5   | An SMS match                     | DB        | SMS estimate then feed row: matched, one transaction with `sms` and `feed_row` evidence, still pending. Then a statement: the same transaction is cleared and confirmed; no extra transaction.                                                                                                                                                                         |
| 6   | Running-balance mismatch         | core + DB | Row 3 prints the wrong balance: `balance_mismatch` naming row 3 with the difference; closing that does not add up: `rowIndex` null. Nothing written to the ledger; the snapshot is stored `held`.                                                                                                                                                                      |
| 7   | Partial page or date coverage    | core + DB | `partial`: held. `complete` with a missing page (balance jump): held. Rows outside the coverage: `invalid_input`. `unknown`: applied, no missing-row check, `seenCompleteTo` unchanged.                                                                                                                                                                                |
| 8   | Before Track from                | core + DB | Rows before the start: left out (`beforeTrackFrom`), no question. Coverage ending before it: held `before_track_from`. A broken row before the start still holds.                                                                                                                                                                                                      |
| 9   | Interrupted or uncertain apply   | DB        | A failure injected after the snapshot insert and mid-write (test seam): nothing visible, status `not_found`, the retry with the same key applies once. A committed apply whose result is dropped: status by key returns it; a re-apply returns `replayed`.                                                                                                             |
| 10  | Concurrent callers               | DB        | Same key twice at once: one `applied`, one `replayed`. Same key on two accounts: one `conflict`. Overlapping snapshots at once: no duplicate rows. Feed vs statement import on one account: serialised, no duplicate. Feed vs SMS for one payment: one pending estimate (needs §13). Lock-order test watches `pg_locks` like the existing import and cash-count tests. |
| 11  | Cross-owner and read-only denial | DB + MCP  | Another owner's `accountId`: `not_found` in preview and apply. Another owner's key or id in status: `not_found`. A read token: preview and status allowed, apply `permission_denied` before running, audited `denied`. RLS probes cover both new tables.                                                                                                               |

Also, each a regression test:

- **No verification by feed:** after any apply, `cleared_minor`, checkpoints, `statement_imports` and `statement_rows` are unchanged (property test over random snapshots), and `verifiedAsOf` is unchanged.
- **No never-posted from a gap:** a complete snapshot that lacks a pending SMS estimate leaves it `estimated`, raises no question, and counts it in `estimatesNotInFeed`.
- **Preview has zero mutation:** row counts of every `nett` table before and after a preview, with a read and a read+write token.
- **Stale preview:** an SMS lands between preview and apply: `stale_preview`, nothing written, the key still free; applying the new digest works.
- **Key reuse:** the same key with one row changed: `conflict`, nothing written.
- **Changed rows:** a recorded row now missing from a complete snapshot: `recorded_row_missing`. A row whose text changed: `changed_row`, no duplicate. A recorded row whose estimate was voided: `linked_entry_voided`.
- **Amount differs:** `amount_differs`; nothing created beside the estimate.
- **Statement boundary day:** rows on the checkpoint day pair with that day's statement rows; later rows that day are new.
- **Validation table:** future dates in the owner's zone (20:00 UTC is already tomorrow in Colombo; a later day is refused), malformed and over-long ranges, mixed balances, wrong currency, archived account, cash place, a label with four digits, extra properties.
- **Privacy:** audit detail and every error and hold message contain no description, label or key; a snapshot whose descriptions hold a marker string never puts it in `audit_log`.
- **Undo after parity:** Undo refuses an entry with `feed_row` evidence.
- **Workspace:** Start over wipes both tables; the classification test lists them.
- **MCP contract:** `tools/list` has the three tools with these schemas, scopes and annotations; server instructions tell agents never to add feed rows with `add_transaction`.

Gates before merge: unit and DB tests with two seeds each, `check:functions`, an MCP journey if one fits, then the independent security and money review, the ordered release and a synthetic production check (never owner data or tokens).

## 13. Phase 2 plan and coordination

| Area                | Files (owner per ARCHITECTURE §2)                                                                                                                                                                                                                                             |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pure planner        | `packages/core/src/reconcile/feed-types.ts`, `feed-identity.ts` (digest, fingerprints), `feed-check.ts` (§8.1–8.2), `feed-match.ts` (§8.3–8.5), `feed-plan.ts` (§8.6 transform) [engine]                                                                                      |
| Use-cases           | `packages/server/src/feeds.ts`, `engine/feed-load.ts`, `engine/feed-write.ts`, `contracts-feed.ts` [engine; contract through orchestrator]                                                                                                                                    |
| MCP                 | `packages/mcp/src/schemas.ts`, `tools.ts`, `descriptions.ts` (3 tools, server instructions) [platform]                                                                                                                                                                        |
| Schema              | `supabase/migrations/2026120?xxxxxx_bank_feed.sql`; `packages/server/src/workspace.ts` classification                                                                                                                                                                         |
| Docs                | ARCHITECTURE §5 (a "Bank feed" flow), §9 (22 tools), §3.4 note; DECISIONS entry                                                                                                                                                                                               |
| With parity-entries | `loadPendingLines` `lock` option; `undo-check.ts` refuses on `feed_row`; clearing-candidate locks                                                                                                                                                                             |
| SMS path            | sms planner: before creating, join a **unique** pending `feed` estimate on the routed account with the same signed amount and date in `[P−1, P+2]` (SMS evidence added, no new transaction; several: create, as today). Ingest takes the account's import lock shared (§6.5). |

The SMS change is small but touches a path the parity branch also edits; it lands after parity. Without it, an SMS that arrives after the feed recorded its row adds a second pending estimate, which the next statement flags as never posted. See Q6.

## 14. Draft decision (number assigned at review)

**D-1xx A bank feed is evidence, reconciled through preview and apply, never a statement**

The owner wants an external agent to hand Nett bank-feed snapshots without dressing them as statements or replaying `add_transaction`. Nett gets three MCP tools: `preview_bank_feed` (read, read-only transaction), `apply_bank_feed` (read_write: applies exactly the previewed plan, once, keyed by the caller's `snapshotKey`) and `get_bank_feed_status` (read: readback by key). A snapshot carries one account, a source label, its capture time, a covered range, the caller's completeness, one currency and integer-minor rows; holds and balances are evidence. Rows are identified per source by date, amount, balance, description and occurrence, so overlapping snapshots and replays never add a row twice and equal-looking rows are kept. A row joins an estimate only when it is the unique best match both ways (twins aside); anything else, a balance that does not add up, or partial coverage holds the whole snapshot. Matches are evidence only; unrepresented rows become `feed` estimates that a statement later clears. Feeds never clear lines, write checkpoints, flag never-posted or overwrite balances. Schema: `feed_snapshots`, `feed_rows`, evidence role `feed_row`, source `feed`, all additive. D-100 stands: nothing in Nett reaches a bank.

## 15. Open questions

1. **Hold unit.** The whole snapshot holds on any ambiguity, as the owner worded it. One stubborn ambiguity then stalls the account's feed until a statement verifies that day, the owner resolves it, or the caller narrows its range. Alternative: hold only the look-alike group and apply the rest (safe, since a group is closed under competition). Recommendation: whole snapshot for v1, revisit with real hold rates.
2. **`partial` holds.** Following the owner's words, a `partial` snapshot applies nothing, while `unknown` applies its rows. A caller that hits a page limit should re-read the full range. Confirm, or treat `partial` like `unknown`. Row identity makes both safe against duplicates; the difference is only caution.
3. **How much statement logic new feed rows reuse.** Recommended: the statement row creator in estimate mode (fees, ATM fee splits, refunds, payee-alias settlements, transfers), so a feed files a row as its statement would. Alternative: a minimal creator (rules and history, else a question), simpler but noisier. One sub-question for the owner: should a feed row settle a person by payee alias (D-025) before the statement does? Recommended yes: the alias is his rule, and the statement would do the same.
4. **Foreign-currency estimates.** Recommended: link only; the estimate keeps its amount and no rate is learned until the statement. Alternative: replace the amount with the feed's, which makes balances right sooner on caller-supplied data.
5. **Showing feed evidence in the apps** (web and iPhone together, the parity rule). A transaction detail line "Seen in bank feed <label> on <date>, not a statement", and perhaps "Feed seen to <date>" beside "Verified to the cent". Not in v1 (MCP only); wording and placement are the owner's.
6. **The SMS-side changes** (§13): join a unique feed estimate, and the shared place lock. Recommended in phase 2; without them, a late SMS can duplicate a feed estimate until the next statement.
7. **Retention.** `feed_snapshots` are insert-only and grow by up to 96 a day per account (about 1 KB each when nothing changed). Keep forever, or prune old no-change snapshots with a system job?
8. **Limits:** 96 stored snapshots per account per day, 1,000 rows, 92 days: confirm or change.
9. **Numbers:** the migration timestamp and the decision number.
