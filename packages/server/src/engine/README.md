# Engine (server side)

The use-cases in `ingest.ts`, `imports.ts`, `review.ts`, `entries.ts` and `transactions.ts` are thin; the work is here. The pure planners live in `packages/core/src/{ledger,reconcile,rules,questions}`: every use-case loads plain data (RLS-scoped), calls a planner, and writes the plan in the caller's transaction.

## Map

| Concern                                                                        | Modules                                                                                                                                                                   |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Places, profile, plan context (rules, templates, history, people, fees)        | `places.ts`, `context.ts`, `lines.ts`                                                                                                                                     |
| Writing drafts, links, rule hits; questions (dedupe, urgent push)              | `write.ts`, `questions.ts`                                                                                                                                                |
| SMS: load → `planSms` → write                                                  | `sms.ts`, `sms-load.ts`, `sms-write.ts`, `routing.ts`                                                                                                                     |
| Statements: store → parse → `planImport` → savepoint write → SQL closing check | `import-store.ts`, `import-load.ts`, `import-apply.ts`, `import-write.ts`, `import-result.ts`                                                                             |
| Answers, rules, undo, sweep                                                    | `review-*.ts`, `answers.ts`, `answer-extras.ts`, `route-answer.ts`, `fee-answer.ts`, `rules.ts`, `rule-from-answer.ts`, `reclassify.ts`, `fresh-questions.ts`, `sweep.ts` |
| Entries, receipts, cash, templates                                             | `entry-*.ts`, `receipts.ts`, `receipt-store.ts`, `cash.ts`, `templates.ts`, `voiding.ts`                                                                                  |
| Timeline reads                                                                 | `views.ts`, `list.ts`, `detail.ts`                                                                                                                                        |
| Calls into planning / platform                                                 | `hooks.ts` (tolerates only `NettError('not_implemented')`)                                                                                                                |

## Decisions where the spec is silent

- **Reclassification** replaces the open (Uncategorised / Unidentified) lines when there are any, else every classification line; money lines, Unassigned payment, FX clearing and opening lines are never touched.
- **Manual / receipt entries** on cash or a wallet are `confirmed` (no statement will come, §3.4); on a bank/card or Unassigned payment they stay `estimated` until a statement row clears them.
- **A held import can be re-run**: identical bytes are `duplicate_file` only when a previous import of them reconciled.
- **Rules from answers** match on the statement row's description once the bank confirmed the transaction; an SMS-only transaction without a merchant (a credit names only "DIGITAL BANKING DIVISION") never becomes a rule. A question without a named counterparty offers no rule.
- **A statement row that confirms a still-unclassified estimate** runs the user's rules / templates / history on the row's description and files it (its question auto-resolves).
- **Wallet pass-through** creates the wallet place (kind `wallet`, the bank's currency) the first time a row names it.
- **Foreign SMS amounts** use the latest learned rate, else 346 LKR/USD (D-008); a currency with neither is left to the statement (original stored as `ignored`, reason `no_fx_rate`).
- **amount_mismatch**: a non-FX estimate with a near-identical merchant (similarity ≥ 0.8) and an amount within 10 % is matched; the statement amount wins and the transaction goes to review.
- **Undo** reverts rule-filed transactions to Uncategorised (merchant rules / categorize source) or Unidentified (description rules / transfer_or_spend source) with a fresh question.

## Running

- Unit: `bun run test` (planners, rules, questions). DB: `scripts/test-db.sh 55433` then `NETT_TEST_DATABASE_URL=… bun run test:db` (use-cases, journeys, generated ComBank/Sampath scenarios, isolation).
- Performance budgets: `NETT_TEST_DATABASE_URL=… bun packages/server/test/db/engine/perf.bench.ts` (ingestSms median < 150 ms, 200-row import < 2 s; exits 1 when missed).
