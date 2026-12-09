# Billing: the subscription and who may use Nett

Nett is one auto-renewable monthly subscription with a 14-day free trial, bought in the iPhone app through the App Store (owner decision, 10 Dec 2026). RevenueCat runs the purchase on the phone and tells Nett's server what changed. Nett's own database then holds the answer, so the web app, the iPhone app and agents all read one entitlement.

This page is the contract. Decisions and their reasons: D-152 to D-155.

## 1. What is decided, and what is not ours

| Decided                                     | Where it lives                                     |
| ------------------------------------------- | -------------------------------------------------- |
| One monthly subscription, one entitlement   | App Store Connect, RevenueCat, `nett.entitlements` |
| 14-day free trial                           | The App Store introductory offer, not Nett's code  |
| The price                                   | App Store Connect only. No price in code or copy   |
| Purchase, restore, manage                   | The iPhone app, through RevenueCat and StoreKit    |
| Who may use Nett right now                  | Nett's server (§4), from `nett.entitlements`       |
| No web checkout yet                         | The web shows the status and points to the iPhone  |
| Android later, same entitlement and webhook | Nothing here is specific to Apple (§7)             |

Code never states a price, a trial length or a currency for the subscription. The paywall shows what StoreKit returns for the product, in the person's own storefront.

## 2. What RevenueCat learns

- **App user id: the Supabase user id**, an opaque UUID, always **lowercase** (Swift's `uuidString` is uppercase; RevenueCat ids are case-sensitive, and Postgres and the webhook use lowercase). The app configures RevenueCat only once someone is signed in, with that id, and never with an anonymous one: it calls `logIn` when the person changes and never `logOut`, which would mint an anonymous id.
- **Restore** runs only when the person taps Restore Purchases. A restore that moves a purchase from another Nett account sends a `TRANSFER`, and both people are read again (§5).
- **Nett sends nothing else:** no email, name, phone, bank, balance, transaction or subscriber attribute; neither the app nor the server ever calls an attribute API. RevenueCat still receives what the purchase itself carries from StoreKit (the store transaction, the storefront country, the device's IP address); the privacy policy says so.
- **Never in the demo.** The demo workspace is one shared signed-in account, so the app never configures RevenueCat there and hides Restore Purchases, and the server ignores the demo's id in every webhook. A visitor's own subscription can never be restored onto it.
- On account deletion the server deletes the RevenueCat customer too (§6).

## 3. The data

### `nett.entitlements`

One row per owner and entitlement. Today there is one entitlement, `nett`.

| Column             | Meaning                                                                                 |
| ------------------ | --------------------------------------------------------------------------------------- |
| `owner_id`         | The person (`auth.users`, cascade on delete)                                            |
| `entitlement`      | `nett`. The primary key is `(owner_id, entitlement)`                                    |
| `active`           | RevenueCat says the entitlement is active right now                                     |
| `period_type`      | `trial`, `intro`, `normal` or `prepaid`                                                 |
| `store`            | `app_store`, `play_store`, `promotional` or `other`                                     |
| `environment`      | `production` or `sandbox`                                                               |
| `product_id`       | The store product, for support only                                                     |
| `expires_at`       | When access ends as RevenueCat reports it, grace period included. Null: it does not end |
| `will_renew`       | False once the person has turned renewal off                                            |
| `billing_issue_at` | When the store reported a failed renewal, else null                                     |
| `refreshed_at`     | When the server last read RevenueCat for this person                                    |

- Row level security: a person can read their own rows. Nobody writes them through the app role; the only writer is a `security definer` function the server calls on its system path (`system.ts`).
- A row is replaced as a whole each time the server reads RevenueCat. It is never merged from a webhook's fields (§5).

### `nett.billing_events`

One row per authenticated webhook event id, so a retried delivery is answered without doing the work twice: the event id, its type, its environment, when it arrived and its state (`processing`, `applied`, or `ignored` with a reason). A retry of a finished event is answered from its row and stores nothing new. Refused calls (a wrong `Authorization`) and RevenueCat's test events are never stored, so nobody outside can fill the table. No payload, price, country or store transaction id is kept. Rows older than 90 days are deleted by the `billing` function's hourly job (§5).

## 4. Access: one pure rule

`@nett/core` `billing.ts` decides, from the person's row, whether they are the demo workspace, and the time:

| State    | When                                                                       | Uses Nett |
| -------- | -------------------------------------------------------------------------- | --------- |
| `demo`   | The demo workspace (`profiles.is_demo`)                                    | yes       |
| `trial`  | Active, `period_type` `trial`                                              | yes       |
| `active` | Active, any other period type                                              | yes       |
| `grace`  | Active with a billing issue: the store is still retrying, access continues | yes       |
| `lapsed` | Had the entitlement, not active now                                        | no        |
| `none`   | Never had it                                                               | no        |

- "Active" means RevenueCat said active and `expires_at` is null or after now. A row whose `expires_at` has passed is `lapsed` even before the expiry webhook lands.
- Sandbox purchases count. App Review buys in the sandbox against the production server, and TestFlight builds only ever buy in the sandbox, so refusing them would fail review. The environment is stored, so production numbers can leave sandbox rows out.
- **Grace** needs the App Store's Billing Grace Period switched on for the subscription (App Store Connect › Subscriptions › Billing Grace Period); without it a failed renewal ends access at once.
- **Without access (`lapsed`, `none`; owner decision, 10 Dec 2026, D-173):**
  - The apps show the paywall in place of every screen except Settings, where the person can see the subscription, Restore Purchases, Manage subscription, export their data, sign out and delete the account.
  - Bank SMS and the Shortcut keep being stored and processed (`ingest` does not check access), so nothing is lost while the subscription is off and the person comes back to a complete ledger. The AI is paused for them (no model calls), so a lapsed account costs nothing; what arrives is filed by rules and questions, and the questions wait for their return.
  - **One check on the server, `billing.requireAccess`,** refuses everything else with `subscription_required`: the app API (HTTP `402`), MCP (`Error (subscription_required): …`) and the web's Server Actions, route handlers and page data alike. An old build, an agent or a hand-made request cannot get around the paywall.
  - **Always open, whatever the state:** reading the profile and the subscription view; `refresh`; the news switch in Settings (withdrawing consent is never paywalled); onboarding's save (the account is saved before the paywall, D-172); profile and Track from settings; devices, the Shortcut's setup and push tokens (capture keeps working); export; sign out; account deletion.
  - The web app shows the same Settings-only state and points to the iPhone app to subscribe, with no price and no purchase link.
- **A renewal the webhook missed.** The `billing` function's hourly job reads RevenueCat again for every row that says active but whose `expires_at` has passed while `will_renew` is true, so a lost renewal event locks nobody out for longer than an hour, and the app's `refresh` fixes it at once. `requireAccess` itself never calls RevenueCat: it only reads the row.

## 5. The webhook

```
POST https://qvyiwmqswyertmqhqugc.supabase.co/functions/v1/billing/revenuecat
Authorization: <the value set in RevenueCat's webhook settings>
```

A new Edge Function, `billing`, in the same Supabase project as `app` and `ingest`. It is not a new backend: the same packages, the same release.

1. **Authenticate.** The `Authorization` header must equal the function secret `REVENUECAT_WEBHOOK_AUTH`, compared in constant time. Anything else is `401` with no body detail.
2. **Bound the input.** At most 64 KiB. The body is parsed loosely: only the event id, type, environment and the app user ids are read.
3. **Once per event, without losing one.** The event id goes into `nett.billing_events` as `processing`.
   - Already `applied` or `ignored`: `200 {"status":"duplicate"}`.
   - Still `processing` and younger than two minutes (RevenueCat retried while the first delivery is still reading): `503`, so RevenueCat tries again later. Never `duplicate`, or a delivery that then fails would lose the event.
   - `processing` for longer: the earlier delivery died; this one takes it over.
4. **Ignore what is not a person.** An app user id that is not a lowercase UUID of an existing user, or is the demo workspace's (an anonymous RevenueCat id, a deleted account), is `200 {"status":"ignored"}`, so RevenueCat does not retry it forever.
5. **Read the truth, don't trust the event.** For each user the event names (both sides of a `TRANSFER`), the server reads the customer's subscriptions and entitlements from RevenueCat's v2 API (`GET /v2/projects/{project}/customers/{id}/…`, `REVENUECAT_SECRET_KEY`) and replaces the person's row from that answer. Events can arrive late, twice or out of order; reading the current state makes the order irrelevant. RevenueCat delivers at least once, retries five times over about 80 minutes and waits 60 seconds for an answer.
6. **Say if it failed.** RevenueCat unreachable or answering an error: `503`, and the event's row is removed, so RevenueCat's retry does the work again.
7. **Answer nothing personal; audit per person.** The response is a status word, never entitlement data. An event that changed a person's row writes one audit row (`billing.webhook`) under that person, with the outcome and never the payload. Ignored events keep only their `billing_events` row; refusals and test events leave nothing.

`TEST` events (RevenueCat's "Send test event") are answered `200 {"status":"test"}` after step 1, with nothing stored.

**The hourly job.** pg_cron calls `POST /functions/v1/billing/tick` through pg_net with its own secret (a `nett.call_function` beside `nett.call_app`, which only reaches the web app). It retries RevenueCat deletions from `nett.billing_deletions`, re-reads the missed renewals above and prunes old events. Every RevenueCat call Nett makes runs in the Supabase functions, so the secret key lives in one place.

## 6. The API

| Caller           | Call                                   | Does                                                                                                                  |
| ---------------- | -------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Web              | `billing.getAccess(ctx)`               | The state of §4, `expiresAt`, `willRenew`, `store`                                                                    |
| iPhone app       | `GET /v1/subscription`                 | The same view                                                                                                         |
| iPhone app       | `POST /v1/subscription/refresh`        | Reads RevenueCat for this person now, then answers like `GET`. At most 10 an hour                                     |
| Account deletion | inside `accountDeletion.deleteAccount` | Queues the RevenueCat customer's deletion in `nett.billing_deletions`; the `billing` function's hourly job deletes it |

- After a purchase or a restore the app calls `refresh`, so access never waits on a webhook. The webhook is what keeps every other device right.
- The view is the same shape everywhere (`contracts-billing.ts`), and the app API's fixture ships with its NettKit contract case in the same pull request.
- **The deletion keeps only an id, and the `billing` function does the deleting.** Before the auth user is deleted, the use-case writes the lowercase user id into `nett.billing_deletions` on the system path (no owner, no other column). The `billing` function's hourly job asks RevenueCat to delete each queued customer and removes the row on success, retrying on failure. This is its own job, not the storage sweep (D-119 stays about files), and the web, the app API and the use-case never hold the RevenueCat key.
- Deleting the account does not stop the App Store billing the person: only they can, in their Apple account. When the state is `trial`, `active` or `grace` and the store is `app_store`, the deletion sheet says so and offers Manage subscription first.

## 7. Android later

Nothing in the table, the rule or the webhook is Apple's: Play purchases arrive through the same RevenueCat project, with the same app user id, as `store = play_store`. The Kotlin app configures RevenueCat with the same id and reads the same `GET /v1/subscription`.

## 8. Secrets and settings

| Name                      | Where                                       | What                                                                                        |
| ------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `REVENUECAT_WEBHOOK_AUTH` | functions                                   | The webhook's `Authorization` value, random, 32+ bytes                                      |
| `BILLING_TICK_SECRET`     | functions and the database vault            | Authenticates pg_cron's hourly call to `billing/tick`                                       |
| `REVENUECAT_SECRET_KEY`   | functions (`billing` and `app` only use it) | A v2 secret key that may read customers and delete them. Never in the web app or `apps/mcp` |
| RevenueCat public key     | iPhone                                      | Public by design, like the Supabase publishable key                                         |

Neither secret is ever logged, put in a client or used in a test: tests pass a RevenueCat double.
