# Billing: the subscription and who may use Nett

Nett is one auto-renewable monthly subscription with a 14-day free trial, bought in the iPhone app through the App Store (owner decision, 10 Dec 2026). RevenueCat runs the purchase on the phone and tells Nett's server what changed. Nett's own database then holds the answer, so the web app, the iPhone app and agents all read one entitlement.

This page is the contract. Decisions and their reasons: D-152 to D-155, D-163 to D-166, D-173, D-180.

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

| Column             | Meaning                                                                                                 |
| ------------------ | ------------------------------------------------------------------------------------------------------- |
| `owner_id`         | The person (`auth.users`, cascade on delete)                                                            |
| `entitlement`      | `nett`. The primary key is `(owner_id, entitlement)`                                                    |
| `active`           | RevenueCat says the entitlement is active right now                                                     |
| `period_type`      | `trial`, `intro`, `normal` or `prepaid` (RevenueCat's v2 tells only `trial` apart: D-164)               |
| `store`            | `app_store` (the Mac App Store too), `play_store`, `promotional` or `other`                             |
| `environment`      | `production` or `sandbox` (an environment RevenueCat adds later counts as `sandbox`)                    |
| `product_id`       | The store's product id (the App Store's), for support only, when RevenueCat's answer carries it (D-164) |
| `expires_at`       | When access ends as RevenueCat reports it, grace period included. Null: it does not end                 |
| `will_renew`       | False once the person has turned renewal off                                                            |
| `billing_issue_at` | When Nett first saw the store report a failed renewal, kept while it lasts, else null                   |
| `refreshed_at`     | When the RevenueCat read that wrote the row started                                                     |

- Row level security: a person can read their own rows. Nobody writes them through the app role; the only writers are two `security definer` functions the server calls on its system path (`system.ts`): `nett.billing_replace_entitlement`, and `nett.billing_entitlement_absent` when RevenueCat knows no `nett` entitlement for the person (a row they have becomes inactive, keeping its store, product and expiry for support; without one nothing is written). Both refuse an owner that does not exist and the demo workspace.
- A row is replaced as a whole each time the server reads RevenueCat. It is never merged from a webhook's fields (§5). **An older read never overwrites a newer one:** every writer (the webhook, the refresh, the hourly jobs) stamps the time just before its own RevenueCat call, and a write whose read started before the stored `refreshed_at` changes nothing, so whichever finishes last, the latest read wins. How RevenueCat's answer maps onto it: D-164 (active and `expires_at` from the customer's active entitlement, grace included; the rest from the subscription that carries `nett`).
- Start over keeps the row (`nett.workspace_kept_tables()`, D-166); deleting the account cascades it.

### `nett.billing_events`

One row per authenticated webhook event id, so a retried delivery is answered without doing the work twice: the event id, its type (`UNKNOWN` for one Nett can't keep), its environment (`production`, `sandbox` or `unknown`), when it arrived, when the delivery now working on it started (`claimed_at`), its state (`processing`, `applied`, or `ignored` with a reason: `not_a_person`, or `demo` when the only person it names is the demo workspace) and when it finished. A retry of a finished event is answered from its row and stores nothing new. Refused calls (a wrong `Authorization`) and RevenueCat's test events are never stored, so nobody outside can fill the table. No payload, price, country or store transaction id is kept. Rows older than 90 days are deleted by the hourly jobs (§5).

### `nett.billing_daily` and the admin panel

Per-day counters (Colombo days) for the admin panel's Subscriptions page, because entitlement rows are replaced and keep no history: RevenueCat read errors (the webhook's, a refresh's, the hourly re-reads'), trials started (a row becomes a live trial) and trials converted (a live trial becomes a live paid period). Counts only; pruned with the events. `nett.admin_billing_snapshot()` returns the page's aggregates to admins only (docs/admin.md): people by state and environment (cells under 5 hidden, the total then rounded to 5), 30 days of trials (under 5 hidden), webhook events by day, type, state and reason, the newest event's time, read errors, and the RevenueCat deletions waiting, retrying and given up. Never an id.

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
  - **One check on the server, `billing.requireAccess`,** refuses everything else with `subscription_required`: the app API (HTTP `402`), MCP (`Error (subscription_required): …` with a structured error, audited as `denied` with `detail.error: 'permission_denied'`, the row every denial writes) and the web's Server Actions, route handlers and page data alike. An old build, an agent or a hand-made request cannot get around the paywall. The refusal is `permission_denied` carrying `refusal: 'subscription_required'` (`billing.isSubscriptionRequired`, D-163).
  - **Always open, whatever the state** (Settings stays open, and withdrawing access or consent is never paywalled): reading the profile and the subscription view; `refresh`; the news switch in Settings; onboarding's save (the account is saved before the paywall, D-172); sending Apple's sign-in code (`/v1/auth/apple/code`, so deletion can revoke Apple); profile and Track from settings, the AI switch and AI consent; devices, the Shortcut's setup, push tokens and bound SMS senders (capture keeps working); revoking agent tokens and connected apps; deleting what the AI remembers; reading the activity log; export; sign out; account deletion. As data, one list every surface checks (`ALWAYS_OPEN_CALLS` in `contracts-billing.ts`): `billing.requireAccess(ctx, call)` lets `profile.read`, `subscription.read`, `subscription.refresh`, `news.consent`, `onboarding.save`, `auth.apple_code`, `profile.update`, `devices`, `shortcut.setup`, `push_tokens`, `sms_senders`, `agents.revoke`, `memory.delete`, `activity.read`, `export`, `sign_out` and `account.delete` pass without reading anything; `workspace`, everything else, needs access. Only the listed names count (a `Set`, never a prototype key).
  - **The AI pauses** through the AI gate: with enforcement on, it answers `off` (cause `subscription`) for a person without access, after their own switch and consent and before Nett's own state.
  - **The switch, `NETT_BILLING_ENFORCE`:** the check runs only where it is `on`, and it ships off. Wired today: MCP (every tool call before it runs; the bank feed preview, unaudited by design, is refused without an audit row) and MCP's AI. The app API, the web, and the web's hourly tick (whose category jobs call the model) are wired in their slices.
  - The web app shows the same Settings-only state and points to the iPhone app to subscribe, with no price and no purchase link.
- **A renewal the webhook missed.** The hourly jobs read RevenueCat again for every row that says active but whose `expires_at` has passed while `will_renew` is true (up to 100 a run, skipping rows read in the last 15 minutes), so a lost renewal event locks nobody out for longer than an hour, and the app's `refresh` fixes it at once. `requireAccess` itself never calls RevenueCat: it only reads the row.

## 5. The webhook

```
POST https://qvyiwmqswyertmqhqugc.supabase.co/functions/v1/billing/revenuecat
Authorization: <the value set in RevenueCat's webhook settings>
```

A new Edge Function, `billing`, in the same Supabase project as `app` and `ingest`. It is not a new backend: the same packages, the same release.

Only `POST /billing/revenuecat`: any other path is `404`, any other method `405`.

1. **Authenticate.** The `Authorization` header must equal the function secret `REVENUECAT_WEBHOOK_AUTH`, compared in constant time, before the body is read. Anything else, a function without the secret included, is `401` with no body at all.
2. **Bound the input.** At most 64 KiB (`413 {"status":"too_large"}`). The body is parsed loosely: only the event id, type, environment and the app user ids are read (`app_user_id`, `original_app_user_id`, `aliases`, and both sides of a `TRANSFER`: `transferred_from`, `transferred_to`), lowercase UUIDs only, each once, at most 20, both sides of a `TRANSFER` first so the cap never drops one. No event, or an id outside `[A-Za-z0-9_.:-]{1,128}`: `400 {"status":"invalid"}`.
3. **Once per event, without losing one.** The event id goes into `nett.billing_events` as `processing`.
   - Already `applied` or `ignored`: `200 {"status":"duplicate"}`.
   - Still `processing` and younger than two minutes (RevenueCat retried while the first delivery is still reading): `503 {"status":"busy"}`, so RevenueCat tries again later. Never `duplicate`, or a delivery that then fails would lose the event.
   - `processing` for longer: the earlier delivery died; this one takes it over. A delivery finishes or forgets the event only while it still holds it (its `claimed_at`), so a slow first delivery can never finish or forget a takeover's work.
4. **Ignore what is not a person.** An app user id that is not a lowercase UUID of an existing user, or is the demo workspace's (an anonymous RevenueCat id, a deleted account), is `200 {"status":"ignored"}`, so RevenueCat does not retry it forever. A person whose account goes while RevenueCat is being read is skipped the same way.
5. **Read the truth, don't trust the event.** For each user the event names (both sides of a `TRANSFER`), the server reads the customer's subscriptions and entitlements from RevenueCat's v2 API (`GET /v2/projects/{project}/customers/{id}/…`, `REVENUECAT_SECRET_KEY`) and replaces the person's row from that answer. Events can arrive late, twice or out of order; reading the current state makes the order irrelevant. RevenueCat delivers at least once, retries five times over about 80 minutes and waits 60 seconds for an answer.
   Every person is read first and written after, so when one read fails (one side of a `TRANSFER`) nobody's row changes.
6. **Say if it failed.** RevenueCat unreachable or answering an error: `503 {"status":"unavailable"}`, and the event's row is removed, so RevenueCat's retry does the work again. Any other failure (the database) does the same. **A 404 means "no customer" only when RevenueCat says so:** its v2 error body with `type: "resource_missing"` naming `customer_id` (or no param) for the customer itself. Any other 404, and a 404 for the subscriptions after the customer answered, is an error (`http_404`) and retried: it never lapses a row or finishes a deletion. (A key that does not belong to the project answers `authorization_error` (to be confirmed in the sandbox, §9), so a wrong project id is never read as a missing customer.)
7. **Answer nothing personal; audit per person.** The response is a status word, never entitlement data: `200 {"status":"applied"}` when the event's people were read and written. An event that changed a person's row writes one audit row (`billing.webhook`, actor `system` labelled `RevenueCat`, outcome `ok`) under that person, never with the payload. Ignored events keep only their `billing_events` row; refusals and test events leave nothing.

`TEST` events (RevenueCat's "Send test event") are answered `200 {"status":"test"}` after step 1, with nothing stored.

**The hourly jobs.** Billing's scheduled work runs in the `jobs` Edge Function (D-180), which pg_cron calls hourly through pg_net (`nett.call_function('jobs', '/hourly')`, at :17): `billing.missed_renewals` (§4), `billing.revenuecat_deletions` (§6) and `billing.prune_events` (events and daily counters older than 90 days). Each job has a limit of at most 30 seconds of the run's one 110-second deadline, which answers inside the 120 s pg_net waits (the deletion follow-ups go first; a job still running at its limit is recorded as `timed_out`; a job the deadline reaches is recorded as `skipped`) and records its run in `nett.job_runs` (outcome, counts, an error code); without the RevenueCat key the first two record `skipped`. Every RevenueCat call Nett makes runs in the Supabase functions, so the secret key lives in one place.

## 6. The API

| Caller           | Call                                   | Does                                                                                                          |
| ---------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Web              | `billing.getAccess(ctx)`               | The state of §4, `expiresAt`, `willRenew`, `store`                                                            |
| iPhone app       | `GET /v1/subscription`                 | The same view                                                                                                 |
| iPhone app       | `POST /v1/subscription/refresh`        | `billing.refreshFromStore`: reads RevenueCat for this person now, then answers like `GET`. At most 10 an hour |
| Account deletion | inside `accountDeletion.deleteAccount` | Queues the RevenueCat customer's deletion (`nett.deletion_followups`); the hourly jobs delete it              |

- After a purchase or a restore the app calls `refresh`, so access never waits on a webhook. The webhook is what keeps every other device right.
- The view is the same shape everywhere (`contracts-billing.ts`), and the app API's fixture ships with its NettKit contract case in the same pull request.
- **The refresh** reads RevenueCat outside any transaction and replaces the row on the system path. Refused refreshes don't count toward the 10, failed ones do (D-166); the demo never reaches RevenueCat. Audited as `billing.refresh` (ok with whether the row changed, error with RevenueCat's failure code, denied when limited). A RevenueCat failure is thrown as a `RevenueCatError` for the adapter to answer "try again".
- **The deletion queues the RevenueCat customer, and the hourly jobs delete it** (D-155, D-165). After the files are gone and before the auth user is deleted, the use-case writes a `revenuecat_customer` follow-up with the lowercase user id into `nett.deletion_followups` on the system path (D-180); if it cannot, the deletion stops there (step `followups`), with the account still there. The hourly jobs act on a row only once the auth user is confirmed gone (`nett.auth_user_exists`): a row whose person still exists (a deletion that stopped half way) is skipped, not failed, and looked at again an hour later. They ask RevenueCat to delete the customer and remove the row on success (RevenueCat answering `resource_missing` for the customer counts; any other 404 is retried); a failure waits 1, 2, 4, 8, 16 hours, then a day, never less than RevenueCat asks; a row not done within 7 days of being queued is given up, kept with its last error and counted by the admin snapshot, for an operator. Queued again (the person deletes again after a deletion that stopped), a row starts over, its 7 days counted from the new deletion; a job still holding the old row can neither give it up nor defer it (both are fenced on the row's `created_at`). The job's own time running out is not RevenueCat failing: the row stays as it was and is due again when its 15-minute lease ends, and nothing is counted as a failure or a read error. The storage sweep (D-119) stays about files, and the web, the app API and the use-case never hold the RevenueCat key.
- Deleting the account does not stop the App Store billing the person: only they can, in their Apple account. When the state is `trial`, `active` or `grace` and the store is `app_store`, the deletion sheet says so and offers Manage subscription first.

## 7. Android later

Nothing in the table, the rule or the webhook is Apple's: Play purchases arrive through the same RevenueCat project, with the same app user id, as `store = play_store`. The Kotlin app configures RevenueCat with the same id and reads the same `GET /v1/subscription`.

## 8. Secrets and settings

| Name                      | Where                                                      | What                                                                                                                          |
| ------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `REVENUECAT_WEBHOOK_AUTH` | functions (`billing`, required)                            | The webhook's `Authorization` value, sent verbatim (often `Bearer <random>`), 32+ characters                                  |
| `REVENUECAT_SECRET_KEY`   | functions (`billing` required, `jobs`; `app` with refresh) | A v2 secret key (`sk_…`) that may read customers and subscriptions and delete customers. Never in the web app or `apps/mcp`   |
| `REVENUECAT_PROJECT_ID`   | functions, beside the key                                  | The RevenueCat project the key belongs to                                                                                     |
| `NETT_BILLING_ENFORCE`    | functions (today `mcp`; the web with its slice)            | `on` turns `requireAccess` and the AI pause on; anything else leaves them off. Ships off                                      |
| `JOBS_SECRET`             | functions (`jobs`, required) and the vault                 | pg_cron's bearer secret for `POST /jobs/hourly`, 32+ characters (the vault's `nett_jobs_secret`, beside `nett_functions_url`) |
| RevenueCat public key     | iPhone                                                     | Public by design, like the Supabase publishable key                                                                           |

No secret is ever logged, put in a client or used in a test: tests pass a RevenueCat double. An invalid one reads as unset at cold start with one warning that names it, never its value, and a function that needs it refuses to start.

## 9. Before the RevenueCat keys go in: what only the sandbox can confirm

The RevenueCat adapter follows RevenueCat's v2 reference and its samples (revenuecat.com/docs/api-v2, read 10 Dec 2026), but no real answer has been read yet: sandbox purchases need the App Store's Paid Apps agreement. Before `NETT_BILLING_ENFORCE` is set to `on` anywhere, read real sandbox answers (a trial, a renewal, a grace period, a refund or expiry, a TRANSFER, a promotional grant, a deleted customer) and confirm each line below, changing the adapter and this page where one is wrong:

The 404 and project-id items gate setting the keys at all, because the webhook and the hourly jobs act as soon as the keys exist; the rest gate switching enforcement on.

- [ ] **A wrong project id answers `authorization_error`, never `resource_missing`** (the reason the adapter does not check the project at start). If a wrong project id answered a 404 with no `param`, deletion follow-ups would be marked done without deleting anything.
- [ ] **The grace period is in `active_entitlements[].expires_at`** (D-164's core claim): during a billing-grace period the customer's active entitlement stays, with an expiry at the grace period's end, so `grace` keeps access. If it is not, `grace` would read as `lapsed` and lock out a paying person.
- [ ] **`environment` reads `production` and `sandbox`** (lowercase, as v2's samples show) on subscriptions; anything else is counted as `sandbox`.
- [ ] **A missing customer answers `404` with `type: "resource_missing"`** and `param: "customer_id"` (or no param), on the customer read and on the delete. Any other 404 is retried and never lapses a row or finishes a deletion, so a different body would stall reads, not harm anyone.
- [ ] **Entitlements granted outside a subscription** (a promotional grant in RevenueCat's dashboard) appear in `/subscriptions` with `store: "promotional"` and the `nett` entitlement. If they do not, such a grant reads as no entitlement.
- [ ] **The store's product id** rides on the product inside the subscription's entitlements (`entitlements.items[].products.items[].store_identifier`); otherwise `product_id` stays null (support only).
- [ ] **A trial reads `status: "trialing"`**, a failed renewal in grace `in_grace_period`, and in billing retry `in_billing_retry`.
- [ ] **The webhook's `Authorization` header** arrives exactly as typed in RevenueCat's settings, and a `TRANSFER` names both sides in `transferred_from` and `transferred_to`.
