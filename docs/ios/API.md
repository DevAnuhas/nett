# Nett app API (`/functions/v1/app/v1/...`)

The JSON API the iPhone app talks to. The contract is `docs/ios/ARCHITECTURE.md` §4; this page is
the reference for people (and the behaviour the contract leaves open). Code: `packages/app-api`
(`createAppApiHandler`), served by the Edge Function `supabase/functions/app`. Every response shape
is pinned by a real recorded call in `packages/app-api/fixtures/` (see its README).

```sh
export NETT_APP_API=https://qvyiwmqswyertmqhqugc.supabase.co/functions/v1/app
export TOKEN=<a Supabase access token for your user>      # never a service key
curl -s "$NETT_APP_API/v1/me" -H "authorization: Bearer $TOKEN" -H 'x-nett-client: ios/1.0 (1)'
```

## Rules

- **Auth.** `Authorization: Bearer <Supabase access token>`, verified against the project JWKS:
  issuer `<SUPABASE>/auth/v1`, audience `authenticated`, ES256 / RS256 / EdDSA, `exp` and `sub`
  required, 5 s clock tolerance. Refused with 401 (`WWW-Authenticate: Bearer`): no or malformed
  bearer, a bad signature or claims, a token with `client_id` (an MCP OAuth client), an anonymous
  session, a role other than `authenticated`, a `sub` that is not a UUID. If the key set cannot be
  read (a non-200 or non-JSON answer, a timeout, fetch failing) the answer is **503 `unavailable`
  with `Retry-After: 5`, not 401**, so an Auth outage does not sign the app out. Only the key
  getter's own failures count (as MCP, D-059): anything wrong with the token itself, a forged
  header without `kid` included, stays a 401. One route takes no token at all: `POST
  /v1/demo/session` ("Explore the demo", below).
- **Live session** (D-090, D-118). A valid token is not enough: its `session_id` must name a
  Supabase Auth session that still exists, is before its `not_after`, belongs to the token's own
  user and is a person's sign-in, not an OAuth client's (`nett.sign_in_session_is_active(session,
  user)`, asked on every request). After Sign out everywhere, a timed-out session or account
  deletion, the token is refused with **401** ("Your session has ended. Sign in again.",
  `WWW-Authenticate: Bearer`), as is a token naming no session, someone else's or an OAuth client's. If the database can't answer, it's **503 `unavailable` with
  `Retry-After: 5`**, never 401, so an outage signs nobody out.
- **Who.** Every call acts as `{ type: 'web', userId: sub, id: <session_id>, label: 'Nett for iPhone' }`
  through `withUser` (RLS). Reads run in a read-only transaction and are not audited. Writes run in
  `audited('app.<name>')`; a write whose input is refused is audited too (outcome `error`). Audit
  details are counts or enums only (never names, text or amounts). A switched-off endpoint is
  refused before any of that: it is neither audited nor counted toward the rate limit.
- **Order of checks.** Route and method (404 / 405) → declared `Content-Length` (413) → bearer and
  its claims (401; 503 if the key set is down) → live session (401; 503 if the database can't say)
  → switched-off endpoint (409, see `features`) → rate limit (429) → body (400 / 413) → input (400)
  → the use-case. `POST /v1/demo/session` stops after the route: any body is 400, then it runs
  (B-013).
- **Paths.** The Edge runtime passes `/app/v1/...`; `/v1/...` and `/functions/v1/app/v1/...` are
  accepted too, and a trailing slash is ignored. A path `:id` that is not a UUID is **404**, like an
  id that does not exist or is someone else's (a missing row is never a leak).
- **Methods.** A known path with another method: 405 with `Allow`. `OPTIONS` is 405 (no CORS: the
  API is for the native app only, and sends no CORS headers).
- **Bodies.** Routes with a body take a JSON **object** with `Content-Type: application/json`
  (a charset parameter is fine); anything else is 400. Routes without a body ignore one. Limits:
  64 KB per body, 7,500,000 bytes on `POST /v1/imports` and `POST /v1/receipts` (checked on the
  declared length and on the bytes actually read), decoded files ≤ 5,250,000 bytes.
- **Queries.** Lists are comma separated (`state=estimated,confirmed`, a repeated key adds to the
  list); numbers are digits only; booleans are `true` / `false`; an empty value is the same as none.
  An unknown key or a repeated single value is 400 (client bugs surface early).
- **Responses.** JSON in `contracts.ts` camelCase; dates `YYYY-MM-DD`; instants ISO 8601 UTC. Every
  Money is `{ minor, currency, formatted }`. Creates answer **200** with the created thing (not 201).
  204 answers have no body. Every response has `Cache-Control: no-store`.
- **Errors.** `{ "error": { "code", "message" } }`: `invalid_input` 400, `unauthorized` 401,
  `permission_denied` 403, `not_found` 404, `method_not_allowed` 405, `conflict` 409,
  `payload_too_large` 413, `unsupported` 422, `rate_limited` 429 (+ `Retry-After`), else `internal`
  500 with a generic message. Messages are written for people and safe to show.
- **Rate limit.** Per user and clock minute: 120 requests and 20 writes, counted in Postgres before
  the call runs (`nett.app_rate`, one atomic upsert, so a burst cannot slip through). Refused calls
  count too. `Retry-After` is the seconds left in the minute. Reads are still served while writes
  are refused. The first refusal of a minute is audited as `app.rate_limited`.
- **Demo workspace.** Refused with 403, as on the web: devices, push tokens, agent tokens, Start
  over, Delete account.
- **Client header.** `X-Nett-Client: ios/<version> (<build>)` is accepted and not stored.

## Endpoints

`→` names the response type (`contracts.ts` unless the contract §4.3 defines it). Writes list their
audit action.

### Home, profile

| Call           | Request                                                                                                                                                                                               | →             | Audit                |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | -------------------- |
| `GET /v1/home` | `?queueLimit` 1-20, default 6                                                                                                                                                                         | `HomeView`    | —                    |
| `GET /v1/me`   | —                                                                                                                                                                                                     | `ProfileView` | —                    |
| `PATCH /v1/me` | at least one of `displayName` (≤ 80, null clears), `pushThresholdMajor` (0-100,000,000), `digestHour` (0-23), `cashCheckWeekday` (0-6), `trackFrom` (below), `onboarding` (below); other keys are 400 | `ProfileView` | `app.update_profile` |

Both methods accept the explicit extension `?capability=ai-settings-v1`. It returns the legacy
profile plus `aiEnabled`, `aiConsent`, `aiConsented` and `aiDisclosureVersion`. With this query, PATCH
also accepts a boolean `aiEnabled` and `aiConsent: { version }`. The server stamps an agreement to the
current approved version. Clients using the original routes receive the original profile and PATCH
schema. The iPhone hides the AI controls if it receives the legacy profile from an older server.

`HomeView` is read in one transaction: `getSafeToSpend`, `getBalances`, `getHoldings` (the same
`holdings` as `GET /v1/plan`, so Home shows an investment place at its value, not its cost: D-038),
`getReviewQueue({ limit })`, the profile, and `cycleSpending` =
`getSpending({ groupBy: 'category', from: cycle.startsOn })` up to today (or the cycle's last day if
it has ended); `null` when Safe to spend has no cycle (provisional).

**Track from.** `ProfileView.trackFrom` is the first day Nett counts (`YYYY-MM-DD`; `null`: no day
chosen, everything counts). Statement rows and SMS from before it are left out, and no question is
raised about them. `PATCH /v1/me` `trackFrom` sets it with the web's rules: the shape is the web's
`updateProfileAction` (`YYYY-MM-DD`), then `access.updateProfile` (`requireTrackFrom`) refuses a day
that does not exist or is after today in the owner's time zone, 400 in the server's words. `null`
is 400: it cannot be cleared, as on the web. A new day applies to what arrives from then on; nothing
already in the ledger moves. Setup's first step sends it together with its flags (the web's
Continue saves the first of this month when no day is set).

`PATCH /v1/me` `onboarding` takes the setup flags the web's onboarding writes
(`updateProfileAction`): some of `accountsDone`, `shortcutDone`, `firstImportDone`, `agentDone`,
`dismissed`, each `true` or `false`. They merge into the stored flags, so finishing a step in the
app finishes it on the web. `continued` (the server derives it) and any other key are 400, and so is
an `onboarding` with no flag when nothing else is sent. The answer is the `ProfileView`, whose
`onboarding` is derived as the web shows it: a step is done when it was continued or the thing it
sets up exists; `continued` holds only the steps left with Continue (where `/onboarding` resumes).

```sh
curl -s "$NETT_APP_API/v1/home?queueLimit=3" -H "authorization: Bearer $TOKEN"
curl -s -X PATCH "$NETT_APP_API/v1/me" -H "authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -d '{"digestHour":21,"pushThresholdMajor":5000}'
curl -s -X PATCH "$NETT_APP_API/v1/me" -H "authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -d '{"onboarding":{"accountsDone":true}}'
curl -s -X PATCH "$NETT_APP_API/v1/me" -H "authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -d '{"trackFrom":"2026-11-01"}'
```

### Places

| Call                            | Request                                                                            | →                                                 | Audit                 |
| ------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------- | --------------------- |
| `GET /v1/accounts`              | —                                                                                  | `AccountsView` (`get_balances` + `systemRole`)    | —                     |
| `POST /v1/accounts`             | `CreateAccountInput` (the use-case's schema)                                       | `AccountSummary`                                  | `app.create_account`  |
| `GET /v1/accounts/:id`          | —                                                                                  | `AccountDetail` (money places only; 20 recent)    | —                     |
| `PATCH /v1/accounts/:id`        | some of `name`, `icon`, `isSpendable`, `numberMasked`, `bankCode`                  | `AccountSummary`                                  | `app.update_account`  |
| `POST /v1/accounts/:id/archive` | —                                                                                  | 204 (a place still holding money or owing is 400) | `app.archive_account` |
| `POST /v1/accounts/:id/aliases` | `{ kind: card_last4 \| account_number \| account_suffix \| payee_pattern, value }` | 204 (another place's alias is 409)                | `app.add_alias`       |
| `GET /v1/institutions`          | —                                                                                  | `{ institutions: InstitutionView[] }`             | —                     |

`AccountsView.categories`, `incomeSources` and `people` are `{ id, name, systemRole }`: the lists
MCP `get_balances` gives (same order, archived places left out), each with its `SystemRole` or
`null` for a place the owner made. The ones Nett makes are `uncategorised`, `bank_fees`, `tax` and
`cash_untracked` (categories) and `interest` and `other_income` (income sources). **Hide
`uncategorised`, `unidentified` and `cash_untracked` from every picker**, as the web does
(`NOT_AN_ANSWER` in `apps/web/src/lib/data/picker.ts`): filing something under "we don't know yet"
answers nothing. Only the first and the last can appear in these lists (`unidentified` is a
clearing place); keep the three so the rule matches the web's. `bank_fees`, `tax`, `interest` and
`other_income` are real answers and stay.

```sh
curl -s -X POST "$NETT_APP_API/v1/accounts" -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"kind":"credit_card","name":"Sample card","currency":"LKR","bankCode":"sampath","aliases":[{"kind":"card_last4","value":"4321"}]}'
```

### Transactions

| Call                                      | Request                                                                                                                                                                                     | →                              | Audit                                                               |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------- |
| `GET /v1/transactions`                    | `TransactionFilter`: `accountId`, `categoryId`, `personId`, `projectId`, `state` (list), `kind` (list), `from`, `to`, `search` (≤ 80), `minAbsMinor`, `limit` (1-200, default 50), `cursor` | `Page<TransactionListItem>`    | —                                                                   |
| `GET /v1/transactions/:id`                | —                                                                                                                                                                                           | `TransactionDetail`            | —                                                                   |
| `POST /v1/transactions`                   | `AddTransactionInput` (MCP `add_transaction` schema; `source` is always `manual`)                                                                                                           | `TransactionDetail`            | `app.add_transaction`                                               |
| `PATCH /v1/transactions/:id`              | some of `classify` (a rule action), `projectId` (null clears), `description` (1-200), `note` (≤ 500, null clears); `saveAsRule` only with `classify`                                        | `TransactionDetail`            | `app.edit_transaction`                                              |
| `POST /v1/transactions/:id/void`          | `{ reason }` (1-200)                                                                                                                                                                        | 204 (statement-confirmed: 409) | `app.void_transaction`                                              |
| `GET /v1/transactions/:id/refile-preview` | `?categoryId` (required)                                                                                                                                                                    | `RefilePreview`                | —                                                                   |
| `POST /v1/transactions/:id/refile`        | `{ categoryId }`                                                                                                                                                                            | `RefileResult`                 | `app.refile_transaction` (detail `filed`, `rule`: `saved` / `none`) |

```sh
curl -s "$NETT_APP_API/v1/transactions?state=estimated,needs_review&kind=purchase&limit=20" -H "authorization: Bearer $TOKEN"
curl -s -X POST "$NETT_APP_API/v1/transactions" -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"amount":{"minor":85000,"currency":"LKR"},"direction":"out","description":"Lunch"}'
```

**Switched off for the first release.** Both refile routes answer **409 `conflict`
"Change category isn't available yet."** before anything runs, unless the handler is created with
`features: { refile: true }`; the Edge function turns nothing on. It is neither audited nor counted
toward the rate limit. The installed app shows "Couldn't check what this files. Change category
isn't available yet." under the category picked and keeps the button off (no sign-out, nothing
written); the wording is the owner's call. The ranking fix is in (see "Which rule" below); the
switch stays off until the owner decides to switch it on and a switch-on PR passes its own review. The contract
below (and its fixtures) is the switched-on one.

**Change category saves a rule** (owner, 4 Dec). `POST /v1/transactions/:id/refile` files the
payment under the category and saves the rule an answer would (core `ruleFromAnswer`, what `PATCH`
with `saveAsRule` runs), or one that outranks a more specific rule (below), and answers which rule,
so the app can offer Undo:

```ts
interface RefilePreview {
  rule: { summary: string } | null; // 'Merchant is "SAMPLE CAFE" -> Groceries'; null: nothing safe to match, only the payment is filed
  alsoFiledTransactionIds: string[]; // other payments waiting in Questions the rule files at once
}
interface RefileResult {
  transaction: TransactionDetail; // filed under the category; not linked to the rule (rule: null)
  rule: { id: string; summary: string; created: boolean } | null; // created: false = the owner's rule that already files it there was reused
  alsoFiledTransactionIds: string[];
}
```

- **Which payments:** only one filed under exactly one plain category, not void, with
  no open question. Anything else is **409 `conflict`** from both routes, the preview included, so
  the preview never promises what the write refuses. A split bill would lose the people's shares (the
  core edit replaces the whole classification side), money for a person would stop being owed, and
  a transfer or a payment in two currencies cannot take a category. A cash count's gap (filed under
  Cash, untracked) is refused too, until the owner decides. Whether a split should keep
  its shares and swap only its category is an owner question, not built. The write locks the
  payment's row first, so an edit elsewhere cannot turn it into a split between the check and the
  edit.
- **Which rule, and reusing one:** the rule must file the next payment like
  this one under the new category in the core's order (place-scoped before any place, `is` before
  `starts with` before `contains`, the longer pattern, then the newest). The rule an answer would
  save does, unless the rule that files the payment now is more specific. Then the rule saved takes
  that rule's whole match (place, field, op, pattern, direction, amount bounds) with the new
  category: it ties with that rule and wins as the newer one. Example: with the owner's
  `Description starts with "SAMPLE BAKERY" on Cash -> Household`, a refile to Groceries saves
  `Description starts with "SAMPLE BAKERY" on Cash -> Groceries`, not `contains`.
  - When the rule that files the payment is already exactly that rule, it is reused and its id
    returned with `created: false`, so a retried POST or a second payment from the same merchant
    does not stack a duplicate.
  - Otherwise a new rule is saved (`created: true`), even when an identical rule sits lower down:
    that one files nothing now. Undo removes only the new rule, which puts the order back.
  - Refiles that would save the same rule wait for each other: a transaction-scoped advisory lock on
    the rule chosen, with the rules read again once it is held.
  - The summary names the match, not amount bounds: a rule copied from an amount-bounded one reads
    like an unbounded one. Its also-filed ids are exact.
- **Ids:** every JSON body has its UUIDs under id keys (`id`, `…Id`, `…Ids`, at any depth)
  lower-cased before it is read, as path ids and queries are, so an upper-case UUID (Swift's
  `uuidString`) still matches. Free text is never touched.
- **What the rule files:** the payment's merchant (`is`, any place) or, without one, its
  description without digits and references (`contains`, on its place), in its direction; or the
  more specific rule's match (above). Payments still waiting for an answer (an open categorize /
  transfer_or_spend question) that it matches are filed at once and their questions auto-resolve;
  payments already filed stay as they are; new ones are filed as they arrive.
  `GET …/refile-preview` runs the same choice and matching and writes nothing (DB tests hold the
  two to the same rule summary and ids).
- **Undo** (the app's, within 8 s) never reverses more than the refile did. When `rule.created`
  is true: `POST /v1/rules/:id/undo`, then `PATCH` the payment back to its previous category with
  `saveAsRule: false`. When it is false (the rule was the owner's already): only the `PATCH`; the
  rule stays and so does everything it filed. Undoing the rule sends what it filed back to
  Questions (Uncategorised for a merchant rule, Unidentified for a description rule, each with a
  fresh question) and leaves the re-filed payment alone, because it is not linked to the rule.
- **Refused:** a void payment or one with an open question (409: answer it in Questions, where the
  answer can teach a rule); a place that is not a category, or Uncategorised / Cash, untracked (400);
  someone else's or unknown payment or category (404).

```sh
curl -s "$NETT_APP_API/v1/transactions/<id>/refile-preview?categoryId=<Groceries id>" -H "authorization: Bearer $TOKEN"
curl -s -X POST "$NETT_APP_API/v1/transactions/<id>/refile" -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"categoryId":"<Groceries id>"}'
```

### Questions and rules

| Call                              | Request                                                                                                                                                                                    | →                               | Audit                                          |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------- | ---------------------------------------------- |
| `GET /v1/questions`               | `?limit` 1-200, default 50                                                                                                                                                                 | `ReviewQueue`                   | —                                              |
| `GET /v1/questions/:id`           | —                                                                                                                                                                                          | `QuestionCard` (open only)      | —                                              |
| `POST /v1/questions/:id/answer`   | `QuestionAnswer`: `optionId` xor `custom`, `saveAsRule?`, `cashCountedMinor?`                                                                                                              | `AnswerQuestionResult`          | `app.resolve_question` (detail `autoResolved`) |
| `POST /v1/questions/:id/dismiss`  | —                                                                                                                                                                                          | 204 (again: 204; answered: 409) | `app.dismiss_question`                         |
| `POST /v1/question-groups/answer` | `AnswerGroupInput`: `{ groupKey, answer: { optionId } \| { custom }, questionId? }`; an `optionId` needs `questionId` (the group's `representativeQuestionId`); `saveAsRule: false` is 400 | `AnswerGroupResult`             | `app.resolve_group` (detail `count`)           |
| `GET /v1/rules`                   | —                                                                                                                                                                                          | `{ rules: RuleView[] }`         | —                                              |
| `POST /v1/rules/:id/undo`         | —                                                                                                                                                                                          | `UndoRuleResult`                | `app.undo_rule` (detail `reverted`)            |

`GET /v1/questions/:id` is for a `?q=<id>` link (a notification, an agent): it answers any **open**
question as its card, also a group member the queue does not list on its own (a group shows only
its representative). Missing, someone else's or malformed: 404 `question not found`. Answered,
dismissed or superseded: 404 `This question is no longer open.` (B-008).

```sh
curl -s -X POST "$NETT_APP_API/v1/question-groups/answer" -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"groupKey":"m:debit:SAMPLE CAFE","questionId":"<representativeQuestionId>","answer":{"optionId":"a"}}'
```

### AI questions and memory

See [AI questions and memory §10](../ai.md#10-app-api-routes-and-mcp-tools) for the shared contract.

| Call                              | Request                                                    | Response                                                    |
| --------------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------- |
| `POST /v1/questions/:id/explain`  | `{ text }`, 1–1,000 characters after trimming              | `ExplainResult`                                             |
| `POST /v1/proposals/:id/answer`   | `{ text, version? }`, with the displayed version on iOS    | Updated `ExplainResult` with a higher version               |
| `POST /v1/proposals/:id/confirm`  | `{ version }`, the preview's version                       | `ConfirmResult`                                             |
| `POST /v1/proposals/:id/undo`     | `{ version }`, the Confirm result's undo version           | `UndoResult`                                                |
| `POST /v1/proposals/:id/remember` | —                                                          | `RememberResult`, the saved fact with a nullable `replaced` |
| `GET /v1/memory`                  | —                                                          | `{ facts: MemoryFact[] }`, newest first                     |
| `PATCH /v1/memory/:id`            | `fact`, `split` or both. A null split clears the pre-fill. | `MemoryFact`                                                |
| `DELETE /v1/memory/:id`           | —                                                          | 204, including an already removed or unavailable fact       |

Explain and Answer audit themselves with `app.explain_question` and `app.answer_proposal`. They
call their model port outside the handler's transaction. With no model port configured they
return 409 `ai_unavailable` with `error.reason: "off"`. Other unavailable reasons are `cap`,
`outage` and `timeout`. Proposal conflicts can carry `error.refusal`. A stale Answer refuses
with `moved_on` before asking the model. The app returns both drafts to the editor and keeps
the normal filing options available.

The native decoder accepts optional card provenance, preselection and remembered proposals, and
optional `ai` on groups. Group AI fields belong to the representative payment only. Questions,
question detail and Home keep their legacy projections until the reviewed rollout permits those
fields. Confirm sends the version of the validated preview the user saw.

### Statements and receipts (base64 files, `via: 'web'`)

| Call                  | Request                                                                                                                                                                         | →                                                                            | Audit                  |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ---------------------- |
| `GET /v1/imports`     | `?limit` 1-100, default 20 (the server returns at most 50 today)                                                                                                                | `ImportStatusView`                                                           | —                      |
| `POST /v1/imports`    | `{ fileName, contentBase64, mimeType?, accountId? }` (mime from the extension when absent)                                                                                      | `ImportResult` (held, failed and duplicate files are 200 with that `status`) | `app.import_statement` |
| `GET /v1/imports/:id` | —                                                                                                                                                                               | `ImportResult`                                                               | —                      |
| `POST /v1/receipts`   | `{ mimeType: image/jpeg \| image/png \| image/heic, contentBase64, fileName?, transactionId?, accountId?, extracted? }`; without `transactionId`, `extracted.total` is required | `AttachReceiptResult` (the same photo twice is one receipt)                  | `app.attach_receipt`   |

Base64 may be standard or URL-safe, padded or not, or a `data:` URL; ≤ 7,000,000 characters.

```sh
curl -s -X POST "$NETT_APP_API/v1/imports" -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d "{\"fileName\":\"combank-nov.csv\",\"contentBase64\":\"$(base64 < combank-nov.csv | tr -d '\n')\"}"
```

### Cash, people, plan, spending

| Call                     | Request                                                                                        | →                                 | Audit                   |
| ------------------------ | ---------------------------------------------------------------------------------------------- | --------------------------------- | ----------------------- |
| `POST /v1/cash-counts`   | `RecordCashCountInput`                                                                         | `CashCountResult`                 | `app.record_cash_count` |
| `GET /v1/people`         | —                                                                                              | `{ people: PersonBalance[] }`     | —                       |
| `POST /v1/people/settle` | `SettlePersonInput`                                                                            | `TransactionDetail` (not wrapped) | `app.settle_person`     |
| `GET /v1/plan`           | —                                                                                              | `PlanScreen`                      | —                       |
| `POST /v1/plan`          | `SetPlanInput` (strict per section)                                                            | `PlanView` (not wrapped)          | `app.set_plan`          |
| `GET /v1/spending`       | `SpendingQuery`: `from`, `to`, `groupBy` (category, merchant, project, day), `includeProjects` | `SpendingReport`                  | —                       |

### Devices, push, agents, audit

| Call                            | Request                                                                                      | →                                                        | Audit                                     |
| ------------------------------- | -------------------------------------------------------------------------------------------- | -------------------------------------------------------- | ----------------------------------------- |
| `GET /v1/devices`               | —                                                                                            | `{ devices: DeviceView[] }` (revoked last)               | —                                         |
| `POST /v1/devices`              | `{ name }` (1-60 after trimming)                                                             | `CreatedDevice` (`token` shown once)                     | `app.create_device`                       |
| `DELETE /v1/devices/:id`        | —                                                                                            | 204 (idempotent)                                         | `app.revoke_device`                       |
| `POST /v1/push-tokens`          | `PushTokenInput`: `{ token: hex 64-200, environment: development \| production, deviceId? }` | 204                                                      | `app.register_push`                       |
| `DELETE /v1/push-tokens/:token` | —                                                                                            | 204 (idempotent; a non-hex token is 400)                 | `app.unregister_push`                     |
| `GET /v1/agents`                | —                                                                                            | `{ tokens: AgentTokenView[], grants: OAuthGrantView[] }` | —                                         |
| `POST /v1/agent-tokens`         | `{ name (1-60), scope: read \| read_write, expiresInDays?: 1-365 \| null }`                  | `CreatedSecret<AgentTokenView>`                          | `app.create_agent_token` (detail `scope`) |
| `DELETE /v1/agent-tokens/:id`   | —                                                                                            | 204                                                      | `app.revoke_agent_token`                  |
| `DELETE /v1/oauth-grants/:id`   | —                                                                                            | 204                                                      | `app.revoke_grant`                        |
| `GET /v1/audit`                 | `?limit` 1-200 (default 50), `before` = the last entry's `id`                                | `{ entries: AuditEntryView[] }`                          | —                                         |

Push tokens: stored lower-case; registering again refreshes the environment, device and last seen;
at most 10 per user (409); a token registered by another account moves to it (the phone changed
hands). Nothing is sent yet (docs/ios/PUSH.md).

```sh
curl -s -X POST "$NETT_APP_API/v1/push-tokens" -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"token":"<64 hex>","environment":"development"}' -o /dev/null -w '%{http_code}\n'   # 204
```

### Start over

The web's Settings → Start over (`apps/web/src/lib/actions/workspace.ts`,
`lib/settings/start-over.ts`) on the web's own reset. Code: `packages/app-api/src/workspace.ts`.

| Call                       | Request                                       | →                      | Audit                                                                                                |
| -------------------------- | --------------------------------------------- | ---------------------- | ---------------------------------------------------------------------------------------------------- |
| `GET /v1/workspace`        | —                                             | `WorkspaceView`        | —                                                                                                    |
| `POST /v1/workspace/reset` | `{ trackFrom, confirmation }` (strict object) | `ResetWorkspaceResult` | `app.reset_workspace` (detail `deleted`: the rows deleted), around the reset's own `workspace.reset` |

```ts
interface StartOverLine {
  // workspace.startOverCountText: the web's own line and count, the same for both apps
  label: string; // the web's words (workspace.startOverList), e.g. 'Every transaction'
  summary: string | null; // what it holds today, e.g. '1,204 transactions'; null when nothing
}
interface KeptLine {
  label: string; // labels only, as the web lists them
}
interface WorkspaceView {
  deletes: StartOverLine[]; // workspace.startOverList('wiped'), in its order
  keeps: KeptLine[]; // workspace.startOverList('kept'), labels only
  trackFrom: string | null; // the first day Nett counts now
  defaultTrackFrom: string; // the first of this month in the owner's zone (the picker's start)
  today: string; // today in the owner's zone: the latest day the reset takes
  phrase: string; // 'start over'
  isDemo: boolean; // the demo sees the lists and cannot start over
}
interface ResetWorkspaceInput {
  trackFrom: string; // YYYY-MM-DD, today or earlier in the owner's zone
  confirmation: string; // what was typed; at most 100 characters
}
// ResetWorkspaceResult (contracts.ts): { trackFrom, deleted: Record<table, number>, deletedTotal }
```

- **When the counts can't be read,** the lists still come: every deleted line with `summary: null`,
  and the rest of the view as usual (D-114). The count runs in a savepoint of its own inside the read,
  so its failure rolls back only the count, and the function's log says why once (`start over
  counts: <cause>`). A failed rollback fails the request; a lost connection fails it too, and the
  log may then also carry the count's line.
- **Older builds.** An app on an older NettKit reads each deleted line's `label` only and ignores
  `summary`; an app on this NettKit against an older server (`rows`, no `summary`) shows no counts.
- **The reset is the web's.** `workspace.resetWorkspace` in the audited transaction
  (`nett.reset_my_workspace` through RLS): every owner table is wiped except the kept ones, the
  system places and categories come back as for a new owner, the setup flags are cleared and
  `track_from` is set. Kept: the profile, phones (`devices`, `ingest_rate`), agent tokens, connected
  apps, push subscriptions and the app's APNs tokens, `app_rate`, the activity log. So this
  iPhone's device token keeps working (Save to Nett keeps sending), and so do its session and push
  token. `GET /v1/workspace` is a read: `workspace.countStartOverThings` (counts of things, no
  content), worded by `workspace.startOverCountText` as the web words them, and the profile. The
  system places and categories a reset brings back are not counted (they are not the person's to
  lose).
- **Typed phrase.** `confirmation` must match `phrase` by the rule the web, the server and the app
  share (`packages/core/src/typed-phrase.ts`: trimmed, runs of spaces one space, lower case; the
  words must match). Anything else is 400 `Type start over to confirm.`, checked before anything runs
  (and audited, outcome `error`). The app's screen enables its button only once the phrase matches;
  the server is not relying on that.
- **First day.** `trackFrom` is required: `YYYY-MM-DD`, today or earlier in the owner's zone (400
  in the server's words). The app's screen has a picker that starts at `defaultTrackFrom` (the
  first of this month) and sends the day picked; the server takes any day up to today from either
  app.
- **Demo.** 403 `Start over is not available in the demo workspace` (`resetWorkspace`'s own check;
  `nett.reset_my_workspace` refuses it too). `GET /v1/workspace` answers the demo with `isDemo:
  true`, as the web shows its lists with "Not available in the demo."
- **Limit.** At most 3 resets per owner in the last hour, the web's included, counted from the
  `workspace.reset` rows in the activity log (database time) under a lock on the owner's profile
  row, so two resets at once cannot both pass. The fourth is 429 `rate_limited`, `Retry-After` =
  the seconds until the hour holds fewer than 3 again (the `(resets − 3 + 1)`-th oldest leaves it,
  not the oldest, when the web's resets made it more than 3), message `You started over 3 times in
  the last hour. Try again in 30 minutes.` It is audited as `denied` (the shared `audited` treats
  any `rate_limited` as a refusal, as the per-minute limit's row is). The per-minute limits apply as
  to every write.
- **Order.** The token and a live session (401, D-090) → the per-minute limits → the body and the
  typed phrase (400) → in the transaction: the reset limit under the profile lock (429) → the first
  day (400) → the demo (403) → the reset → after the commit, the files. A refusal at any step wipes
  nothing and touches no Storage (`workspace.test.ts` pins this order).
- **Retries are safe.** The same reset sent again ends in the same state (the ledger is already a
  new owner's), is logged again and counts toward the limit; the files are removed again (nothing
  is left to remove).
- **Supabase Auth is not the ledger's.** The person's Auth rows (the user, sessions, passkeys and
  factors where the stack has them) are never touched, so they stay signed in, on this iPhone and
  everywhere else.
- **Stored files, after the commit.** Once the transaction has committed, the handler removes
  every object under `<userId>/` in the private `originals` bucket (statement files, receipt
  photos) with `removeOwnerObjects` (`packages/server/src/platform/demo-storage.ts`), using the
  function's `SUPABASE_URL` and Storage key (`SUPABASE_SECRET_KEY`, else
  `SUPABASE_SERVICE_ROLE_KEY`): what the web's `startOverAction` does after its reset. A failure is
  logged (`onError`) and the answer stays 200, as on the web: the ledger is reset, and starting over
  again removes what is left. Without a Storage key the function logs that the files stayed. Either
  way it can be traced: the log line reads `start over: the stored files of <owner id> stayed
  (<cause>)` (never a path or content), and an `app.reset_workspace_files` audit row (outcome
  `error`, detail `{ error: 'storage_failed' | 'no_storage_key' }`) follows the reset's own rows. A
  refused reset (phrase, day, demo, limit) never touches Storage.
- **Audit.** `resetWorkspace` writes `workspace.reset` in the transaction (outcome `ok`; detail
  `trackFrom`, `deletedTotal` and the rows per table), as it does for the web; the route writes
  `app.reset_workspace` around it (detail `{ deleted }`), and its refusals as `error` / `denied`,
  as the web's mutate writes `web.start_over`. The activity log reads them "You started over" and
  "Ledger wiped: Nett starts counting again".

```sh
curl -s "$NETT_APP_API/v1/workspace" -H "authorization: Bearer $TOKEN"
curl -s -X POST "$NETT_APP_API/v1/workspace/reset" -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"trackFrom":"2026-12-01","confirmation":"start over"}'
```

### Delete account

The web's Settings → Delete account (`apps/web/src/lib/actions/account.ts`,
`lib/settings/delete-account.ts`) on the one shared deletion, `accountDeletion.deleteAccount`
(`packages/server/src/account-deletion.ts`, D-107). Code: `packages/app-api/src/account.ts`. The app
adds nothing of its own to the deletion: the typed phrase, the order of the steps, the audit rows
and the outcomes are the use-case's.

| Call                       | Request                            | →                     | Audit                                                                          |
| -------------------------- | ---------------------------------- | --------------------- | ------------------------------------------------------------------------------ |
| `GET /v1/account/deletion` | —                                  | `AccountDeletionView` | —                                                                              |
| `POST /v1/account/delete`  | `{ confirmation }` (strict object) | `DeleteAccountAnswer` | the use-case's own: `account.delete`, and `account.delete_stopped` if it stops |

```ts
interface AccountDeletionView {
  deletes: string[]; // accountDeletion.accountDeletionList(): the web's words, in its order
  phrase: string; // 'delete my account'
  isDemo: boolean; // the demo sees the list and cannot delete
}
interface DeleteAccountInput {
  confirmation: string; // what was typed; at most 100 characters
}
type DeleteAccountAnswer =
  | { status: 'deleted'; filesLeft: boolean } // gone (here, or by another deletion that won the race)
  | { status: 'stopped'; stoppedAt: 'files' | 'account'; title: string; message: string } // still here: try again
  | { status: 'unconfirmed'; title: string; message: string }; // Auth's answer was lost: try again
```

- **Errors mean nothing changed; answers mean something did.** The deletion's first step (one
  transaction as the owner) either switches off every way in but the session or throws, changing
  nothing. Those throws are errors: 400 `invalid_input` `Type delete my account to confirm.` (the
  web's rule: trimmed, runs of spaces one space, lower case), 403 `permission_denied` for the demo,
  500 `internal` for anything else (the database). A body the route refuses before the use-case (not
  JSON, not an object, `confirmation` missing, not a string or over 100 characters, another key) is
  400 too, and audited as the web audits a refused deletion: `account.delete`, outcome `error`,
  detail `{ error }`. Once the first step has committed, every outcome is a 200 answer, never an
  error, so the app can say exactly what happened:
  - `deleted`: the account is gone. `filesLeft: true` when the sweep after it failed (the web's
    "files left" page: a file that landed during the deletion may still be in storage; an operator
    can remove it from the owner id in the log line).
  - `stopped` at `files` (Storage failed: phones, agents and alerts are off, some files may be gone,
    the account and ledger are here) or at `account` (Auth refused or did not answer and the account
    is still there; the files are gone). Trying again finishes the job.
  - `unconfirmed`: Auth was asked and its answer lost, and whether the user is gone could not be
    checked in time. Never "still here": trying again finishes it, or finds the account gone.
- **The words are the web's, sent with the answer.** `stopped` and `unconfirmed` carry the heading
  and sentences the web shows for them (`packages/server/src/account-deletion-words.ts`, which the
  web's `lib/settings/delete-account.ts` re-exports), and the app shows them as they come. The
  refusals' messages are the use-case's own (`Type delete my account to confirm.`).
- **After `deleted`.** Every Supabase Auth session ended with the account (the cascade deletes
  them), so the app signs out locally only: it clears its Keychain session and widget snapshot and
  does not call Auth (there is no session left to end). The same token is refused from then on with
  401 (the live-session rule, D-090), so a second phone signed in to the account signs itself out on
  its next call.
- **Retries are safe.** Every step can run again: a retry after `stopped` or `unconfirmed` picks up
  where it stopped.
- **Couldn't confirm: anything but a 4xx or an answer.** On this call only, the app reads a 5xx
  (with the API's envelope or without: a 500, a gateway's 502, 503 or 504, the platform's 546),
  no answer at all (offline, a timeout, a dropped connection) and an answer it cannot read as "Nett
  couldn't confirm what happened; try again". Never "your data is safe": the deletion may have gone
  partway or all the way. Supabase's wall clock (150 s free, 400 s paid) is per **worker**, and a
  worker serves several requests, so the platform can cut a deletion well inside its own budget;
  the cut arrives as a 546 (wall clock) or 504 (idle) without the envelope. NettKit throws
  `DeleteAccountUnconfirmed` for all of these, so no screen can show another call's words.
- **A 401 here means "probably deleted".** If Auth deleted the user before an answer was lost, the
  retry never reaches the deletion (or `already_deleted`): the session ended with the account, so the
  session check refuses it with 401 (the refresh the app tries first is refused too). So a 401 on
  `POST /v1/account/delete` is not the usual "session ended": the app signs out locally (no
  `/logout`, past the session guard) and says "You're signed out. Your account was deleted or is
  being deleted; signing in again will show whether it still exists." The server keeps its one
  401 for an ended session on every route; it cannot tell a deleted account from a session ended
  another way without looking up the user for a session it has refused.
- **Time.** Before the deletion: the key set (jose's 5 s, only when not cached), the session check
  (8 s), the rate count's connection (5 s: the handler bounds it for own routes). During it: each
  database step waits for a connection at most 5 s and each call to Storage or Auth at most 15 s
  (`DELETE_ACQUIRE_TIMEOUT_MS`, `DELETE_STEP_TIMEOUT_MS`), four such waits and three such calls.
  About 85 s in the worst case with the queries themselves; the app waits up to 120 s. A cut by
  the platform before then is "couldn't confirm" (above).
- **Without a secret key** (`SUPABASE_SECRET_KEY`, else `SUPABASE_SERVICE_ROLE_KEY`) the function
  has neither Storage nor Auth Admin, and `POST /v1/account/delete` is switched off: **409
  `conflict`** before anything runs, "Deleting your account isn't available right now. Nothing was
  deleted.", which the app shows as it comes. A deletion that switched everything off and then
  could not finish would leave the person stranded. The function's log says why (`delete account:
  refused, the function has no secret key`), as Start over's missing key does; no audit row, as
  for any switched-off endpoint.
- **Logs.** A failed step after the first goes to the function's log as `account.delete.<step>:
  <cause>`, the web's scope; the steps that can concern an account already gone (`confirm`,
  `auth_log`, `late_files`) add `owner=<id>`, the only way an operator can finish the clean-up.
- **Not wrapped in `app.<name>`.** The deletion runs its own transactions (step 1 is `audited` as
  `account.delete`; the owner's own rows, audit log included, go with the account), so the route
  runs outside the handler's transaction (B-012). Its per-minute limits are a write's, and its
  refused bodies are audited under `account.delete`.

```sh
curl -s "$NETT_APP_API/v1/account/deletion" -H "authorization: Bearer $TOKEN"
curl -s -X POST "$NETT_APP_API/v1/account/delete" -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"confirmation":"delete my account"}'
```

### Explore the demo

The web's "Explore the demo" (`apps/web/src/lib/actions/auth.ts` `signInDemoAction`) on the shared
demo sign-in, `demoSignIn` (`packages/server/src/platform/demo-auth.ts`), which mints a one-time
magic link for `DEMO_USER_EMAIL` with Auth Admin and hands it over only when that account is the
demo workspace (`profiles.is_demo`). Code: `packages/app-api/src/demo.ts`.

| Call                    | Request           | →             | Audit                                                            |
| ----------------------- | ----------------- | ------------- | ---------------------------------------------------------------- |
| `POST /v1/demo/session` | no token, no body | `DemoSession` | the shared sign-in's own: `app.demo_sign_in` (on the demo's log) |

```ts
interface DemoSession {
  tokenHash: string; // the one-time token's hash: POST <SUPABASE>/auth/v1/verify { type, token_hash }
  type: 'magiclink'; // always: the demo account already exists
}
```

- **The app verifies the token with Auth itself,** as it does a sign-in link's (`verifyTokenHash`),
  and keeps the session like any other sign-in. No session or refresh token passes through this
  API.
- **One token per account at a time.** Auth keeps a single magic-link token for the demo account,
  and every mint replaces it, on the web and in the app alike. Another visitor's mint between this
  answer and the app's verify makes the token stale (Auth answers that it expired). The window is
  about one round trip from the phone; the app then asks once more for a fresh one, as the web's
  `signInDemoAction` tries twice.
- **Refused:** `409 conflict` with the web's words, "The demo is not available right now. Sign in
  with your email instead.", when the function has no `DEMO_USER_EMAIL` (unset, or not an address:
  `_shared/env-parse.ts` logs that at each cold start and every other function runs on) or no
  secret key, or the account is not the demo (a misconfigured email, or one Auth just created).
  `503 unavailable`, same words, with `Retry-After: 5`, when Auth could not mint (logged as the
  function's one line). Any body: `400 invalid_input` ("Send no body."), whatever its size.
- **Its own pool:** the route runs on a pool of one connection of its own (`DemoConfig.sql`), never
  the two connections signed-in calls share, so a flood of anonymous calls can only starve the
  demo.
- **Not counted, not switched:** nobody is signed in, so there is no one to count a rate limit
  against and no session to check. The web's demo sign-in has no limit either; a global cap on demo
  mints for both is a follow-up.

```sh
curl -s -X POST "$NETT_APP_API/v1/demo/session"
```

## Where this differs from MCP

- `POST /v1/transactions` records `source: 'manual'` (MCP: `agent`); imports and receipts record
  `via: 'web'` (MCP: `mcp`).
- `GET /v1/accounts` adds `systemRole` to each category, income source and person (MCP
  `get_balances` lists `{ id, name }`).
- `POST /v1/people/settle` and `POST /v1/plan` answer the object itself; MCP wraps it
  (`{ transaction }`, `{ plan }`).
- `GET /v1/questions` takes up to 200 (MCP 50). `POST /v1/question-groups/answer` takes the
  `AnswerGroupInput` shape (`answer: {...}`); MCP's `resolve_group` takes the same fields flat.
- Receipts are `contentBase64` with JPEG / PNG / HEIC (MCP: `imageBase64`, also WebP and PDF).

## Backend decisions (app API)

- **B-001 Malformed path ids are 404.** The same answer as a missing or foreign row; there is
  nothing for a client to fix but the id, and it reveals nothing.
- **B-002 Strict queries, lenient JSON bodies.** Unknown query keys are 400 (a typo in a filter would
  otherwise silently list everything); bodies validated with MCP schemas drop unknown keys as MCP
  does, while app-only bodies (`PATCH /v1/me`, edits, push tokens, devices) are strict.
- **B-003 JWKS outage is 503 with Retry-After (it used to be 500).** A 401 makes the app sign
  out; an Auth outage must not. The handler logs it through `onError`, with its cause (jose's code
  and words, or fetch's error; Auth's HTTP status needs the shared key set to pass a `customFetch`).
  Any other failure while verifying (a library bug) is a 500, never a 401.
- **B-004 Every write attempt is audited**, invalid input included (as MCP); a rate-limited window
  only once (as ingest), so refusals cannot become an unbounded write path.
- **B-005 Demo refusal of push tokens in server code**, as the web's `claim_push_subscription`
  does it, not in a table trigger: the demo-reset tests seed every table for a demo user.
- **B-006 `GET /v1/imports` accepts `limit` up to 100** as the contract says, though
  `imports.getImportStatus` returns at most 50 today (raising that is a main-thread change).
- **B-007 Rate limit counts per clock minute**, like ingest: a client can make 40 writes across a
  minute boundary. Simple, atomic, and enough against a runaway client.
- **B-008 A closed question is 404 on `GET /v1/questions/:id`.** `QuestionCard` has no status,
  and answering a closed question is 409, so showing its card would offer an answer that cannot be
  given. The web treats a link to a closed question as gone; so does the app. The message says
  "no longer open", which only the owner can see (RLS makes anyone else's question missing).
- **B-009 Refile is its own endpoint, not `PATCH … saveAsRule`.** The edit already saves the rule
  but answers a `TransactionDetail`, which has no room for the rule it saved (the payment is not
  linked to it), and the app needs the rule's id for Undo; changing `PATCH`'s answer would break
  the contract. `refile.ts` builds on the core (`editTransaction`; `deriveRule` and `insertRule`, as
  `ruleFromAnswer` saves a rule, with the ranking choice in `refile-rule.ts`) and the preview
  repeats the core's matching for waiting payments (`applyRuleToWaiting`), kept equal by DB tests;
  both belong in `@nett/server` `entries` once the web gets the same action.
- **B-010 The reset limit is read from the activity log.** `resetWorkspace` already writes a
  `workspace.reset` row per reset and a reset keeps the log, so counting those rows (locked on the
  profile row) needs no new table and no migration, and counts the web's resets too. A DB test
  shows two resets at once get one 200 and one 429, and fail without the lock.
- **B-011 Work after the commit is a route's `afterCommit`**, run by the handler with injected
  services (`removeOwnerFiles`: the Edge function passes `removeOwnerObjects`, tests a recorder).
  Storage cannot join the database transaction, so it runs only once the reset has committed, and
  its failure cannot undo or hide a reset that happened.
- **B-012 A route can run outside the handler's transaction (`own`).** Delete account spans the
  database, Storage and Auth, and opens its own transactions (the first is audited as
  `account.delete` by the use-case itself), so wrapping it in `audited('app.delete_account')` would
  hold a connection across Storage and Auth calls and write a row the deletion then removes with the
  account. An `own` route still passes every check before the use-case (route, auth, live session,
  the per-minute write limit, the body; its count waits at most 5 s for a connection, so the whole
  request's time is known), audits a refused body or input under its use-case's action as a write
  does under `app.<name>`, and gets the injected services (`accountDeletion`: the Edge function's
  Storage and Auth Admin, tests the server tests' fakes).
- **B-013 One route nobody signs in for (`public`).** "Explore the demo" is asked for on the
  sign-in screen, before there is a token. A `public` route skips the token, the session check,
  the feature switch and the rate count; refuses any body with 400; and runs with no actor, no
  transaction and no pool: only the use-cases its services bind (`demoSignIn`, with its own pool of
  one connection and Auth Admin bound in by the handler), so it can reach nobody's data and can't
  take a connection a signed-in call needs. It keeps the envelope,
  `Cache-Control: no-store` and the function's log. Only `POST /v1/demo/session` is public;
  `routes.test.ts` pins that set.
