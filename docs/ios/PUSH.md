# Push to the iPhone app (APNs): prepared, off

`docs/ios/ARCHITECTURE.md` §8. What exists today, on branch `native/app-api`:

- **Tokens.** The app registers its APNs device token with `POST /v1/push-tokens`
  (`{ token, environment, deviceId? }`) and removes it on sign-out with
  `DELETE /v1/push-tokens/:token`. Rows live in `nett.apns_tokens` (migration
  `20261204210000_app_api.sql`): owner-only RLS, unique per owner, at most 10 per user (trigger), a
  token registered by another account moves to it (security-definer trigger), never for the demo
  workspace (refused by the server, as the web refuses push subscriptions).
- **Sender.** `packages/app-api/src/apns.ts`, runtime-agnostic and unit-tested
  (`packages/app-api/test/unit/apns.test.ts`):
  - `apnsConfigFrom(env)` → `ApnsConfig | null` (null unless `NETT_APNS=on`; throws when on but
    half configured);
  - `providerTokens(config)` → the ES256 provider JWT (`kid` = key id, `iss` = team id, `iat`), signed
    with Web Crypto and reused for under 50 minutes;
  - `apnsPayload({ kind, title, body, url })` → `{ aps: { alert: { title, body }, sound, thread-id }, url? }`
    (title and body masked for account numbers again and capped to the outbox limits; `url` only when
    it is an in-app path, which the app opens on tap);
  - `sendApns(fetch, { config, providerToken }, { token, environment }, payload)` → `sent` |
    `drop_token` (410, BadDeviceToken, DeviceTokenNotForTopic) | `retry` (429, 5xx,
    ExpiredProviderToken, network) | `failed`. It never throws for an APNs answer.
- **Nothing sends yet.** The outbox dispatcher (`packages/server/src/platform/dispatch.ts`, main
  thread) only knows web push. Turning APNs on is the change below plus the owner's Apple steps.

## The dispatcher change (main thread, one small PR)

`dispatchNotifications(sql, sender, now)` claims each owner's unsent rows, sends them to every web
push subscription and settles them. APNs tokens are a second kind of target on the same rows:

1. **Inputs.** Add an optional `apns?: { config: ApnsConfig; tokens: ProviderTokens; fetch: Fetch }`
   to `dispatchNotifications` (absent = today's behaviour exactly).
2. **Claim.** In `claim`, next to `select … from nett.push_subscriptions`, read
   `select id, token, environment from nett.apns_tokens order by id` (RLS scopes it to the owner).
   A row is `no_subscriptions` only when the owner has neither web subscriptions nor APNs tokens.
3. **Send.** In `sendRow`, after the web pushes (same `mapLimit` concurrency), for each APNs token:
   `sendApns(apns.fetch, { config: apns.config, providerToken: await apns.tokens.current(now) },
   token, apnsPayload({ kind: row.kind, title: row.title, body: row.body, url: row.url }))`.
   On a `retry` with reason `ExpiredProviderToken`, call `apns.tokens.reset()` once and send again.
4. **Settle.** In `settleRow`, treat `sent` like a web push success (`update nett.apns_tokens set
   last_seen_at = now where id = any(...)`) and `drop_token` like a dead subscription
   (`delete from nett.apns_tokens where id = any(...)`). A row is settled when any target took it or
   every target is dead, as now.
5. **Wire it** in `apps/web/src/app/api/push/dispatch` (where the web-push sender is built):
   `const apnsConfig = apnsConfigFrom(env)`; when not null, pass `{ config, tokens:
   providerTokens(config), fetch: http2Fetch }`.

**HTTP/2 is required by APNs.** Deno's `fetch` negotiates it; Node's global `fetch` (undici) does
not by default. On Vercel, pass a fetch that speaks HTTP/2, e.g. undici's
`fetch(url, { ...init, dispatcher: new Agent({ allowH2: true }) })`, or a small `node:http2`
adapter with the same `(url, init) => Promise<Response>` signature. Test against the sandbox first.

Tests to add with it (main thread): the dispatcher with a fake `Fetch` (a row reaches both a web
subscription and an APNs token; 410 deletes the token row; `NETT_APNS` absent sends nothing to
APNs), and the RLS fixture already has an `apns_tokens` row.

## Environment (web, `apps/web/src/env.ts`, all optional)

| Var                | Value                                                      |
| ------------------ | ---------------------------------------------------------- |
| `NETT_APNS`        | `on` to send; anything else (or unset) sends nothing       |
| `APNS_TEAM_ID`     | `FMS4W53T57` (Arno & Co. LLC)                              |
| `APNS_KEY_ID`      | the 10-character id of the APNs key                        |
| `APNS_PRIVATE_KEY` | the `.p8` file's contents (PEM; `\n` escapes are accepted) |
| `APNS_TOPIC`       | optional; default `com.arnoandco.nett`                     |

`supabase/functions/_shared/env.ts` needs nothing: the Edge Functions only store tokens.

## Apple steps (owner)

1. developer.apple.com → Certificates, Identifiers & Profiles → **Identifiers** →
   `com.arnoandco.nett` → enable **Push Notifications** (no certificate needed for token auth).
2. **Keys** → **+** → name it (e.g. "nett APNs"), tick **Apple Push Notifications service (APNs)**,
   environment **Sandbox & Production**, Continue → Register → **Download** the `.p8` (only once)
   and note the **Key ID**.
3. Vercel → project `nett` → Settings → Environment Variables (Production): `APNS_TEAM_ID`,
   `APNS_KEY_ID`, `APNS_PRIVATE_KEY` (paste the file), then `NETT_APNS=on` when the dispatcher
   change has shipped.
4. The app's entitlement `aps-environment` is `development` in Xcode builds and becomes
   `production` on export for TestFlight (§1); the app sends the matching `environment` with its
   token, and the sender picks `api.sandbox.push.apple.com` or `api.push.apple.com` from it.

Nothing about a push may carry SMS text or a full account number: the outbox already refuses them
(`notify.ts`), and `apnsPayload` masks again.
