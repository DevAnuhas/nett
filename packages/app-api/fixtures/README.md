# App API contract fixtures

One file per app API call (docs/ios/ARCHITECTURE.md §4.4), generated from **real handler
responses** against a synthetic seeded ledger. The server is the source of truth: never edit these by
hand. The Swift tests (`apps/ios/NettKit`) read them from here; `packages/app-api/test/db/contract.test.ts`
replays every request through the handler and fails when a response's shape drifts from its fixture.

```json
{
  "request": {
    "method": "POST",
    "path": "/v1/questions/<question:single>/answer",
    "query": {},
    "body": { "optionId": "<option:single>", "saveAsRule": true }
  },
  "response": {
    "status": 200,
    "body": {
      "questionId": "<question:single>",
      "rule": { "id": "<rule:answered>", "summary": "…" },
      "…": "…"
    }
  }
}
```

- `request.path` is the API path (the app prefixes its base URL `…/functions/v1/app`). `query` holds
  the query string as strings (`{}` when none); `body` is the JSON body or `null`.
- `response.headers` appears only when the app reads one: `retry-after` (429) and `allow` (405).
  A 204 has `"body": null`.
- `index.json` lists the files in the order they were recorded. **Order matters**: the calls share
  one ledger (the transaction `post-transaction` adds is the one `patch-transaction` edits and
  `post-transaction-void` voids; the rule `post-question-group-answer` saves is the one
  `post-rule-undo` undoes).

## Placeholders

| Placeholder                                                                                                                                                                                                                                                                            | Meaning                                                                               |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `<account:combank>`, `<account:sampath>`, `<account:cash>`, `<account:wallet>`                                                                                                                                                                                                         | seeded places (ComBank and Sampath savings, the cash wallet, a PayPal wallet)         |
| `<person:ama>`, `<person:kamal>`, `<person:nimal>`                                                                                                                                                                                                                                     | seeded people                                                                         |
| `<category:groceries>`, `<category:eating-out>`, `<category:transport>`, `<income:salary>`                                                                                                                                                                                             | seeded categories / income source                                                     |
| `<rule:rides>`, `<device:seed>`, `<grant:seed>`, `<cash-count:seed>`                                                                                                                                                                                                                   | other seeded rows                                                                     |
| `<user>`                                                                                                                                                                                                                                                                               | the signed-in user's id                                                               |
| `<account:card>`, `<transaction:cafe>`, `<transaction:added>`, `<question:single>`, `<option:single>`, `<question:dismiss>`, `<group:cafe>`, `<question:cafe>`, `<option:cafe>`, `<rule:answered>`, `<rule:group>`, `<import:reconciled>`, `<device:created>`, `<agent-token:created>` | ids (or a group key / option id) taken from an earlier response in `index.json` order |
| `<question:member>`                                                                                                                                                                                                                                                                    | an open SAMPLE SUPERMARKET member that is not the group's representative              |
| `<unknown>`                                                                                                                                                                                                                                                                            | a fresh random UUID that names nothing (the 404 fixture)                              |
| `<id:N>`                                                                                                                                                                                                                                                                               | any other id in a response, numbered by first appearance within that file             |

`<question:member>` is found before the steps run, as the app can: the group's `sample`
transactions, then each one's `questionId` (`groupMemberQuestion` in `test/db/kit.ts`).

Other stand-ins in responses: every instant is `2026-12-01T04:30:00.000Z`, secrets are
`nett_dev_<token>` / `nett_pat_<token>` (device and agent tokens and their prefixes), the email is
`sample@nett.test`, signed URLs are `https://storage.example.test/<signed-url>`. Dates
(`YYYY-MM-DD`), amounts and texts are as the server returned them. All data is synthetic (the
scenario `two-bank-nov-2026` in `packages/core/test/fixtures/scenarios`, plus a plan, a goal, a
holding, a rule, a device, a cash count and an OAuth grant: `packages/app-api/test/db/seed.ts`).

## Shape, not values

The replay compares **shapes**: the same keys recursively with the same JSON types; a Money
(`{ minor, currency, formatted }`) must stay a Money; `null` matches any type (presence is data);
array elements are merged into one shape, so order does not matter (items with the same date can
swap places between exports, as ids break the tie).

## Regenerate

```sh
scripts/test-db.sh 55450      # an isolated Postgres with every migration
NETT_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55450/postgres \
  packages/app-api/scripts/export-fixtures.sh
```

A new endpoint gets a step in `packages/app-api/test/db/contract-steps.ts` (the test fails until
every route has one), then an export. Additive server changes (new fields) fail the replay until the
fixtures are exported again, which is the point: the Swift models see the new fields.
