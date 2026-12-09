# Domains, apps and identifiers

Where each part of Nett lives on `nettsavings.com`, and the identifiers the stores and Apple see (owner decisions, 10 Dec 2026). Decisions and reasons: D-150, D-151.

## 1. Hosts

| Host                     | Serves                                                                               | Repo        | Vercel project |
| ------------------------ | ------------------------------------------------------------------------------------ | ----------- | -------------- |
| `nettsavings.com`        | Website: marketing, blog, MCP docs, `/privacy`, `/terms`, `/support`, `/download`    | `apps/site` | `site`         |
| `www.nettsavings.com`    | `308` to the apex, same path                                                         | n/a         | `site`         |
| `app.nettsavings.com`    | The web app, admin at `/admin` (role checked on the server)                          | `apps/web`  | `nett`         |
| `mcp.nettsavings.com`    | The remote MCP server                                                                | `apps/mcp`  | `mcp`          |
| `nett-ledger.vercel.app` | `308` to `app.nettsavings.com`, same path, after the cutover, except `/.well-known/` | n/a         | `nett`         |

The API stays where it is: the Supabase Edge Functions `app`, `ingest`, `billing` and `news` on `qvyiwmqswyertmqhqugc.supabase.co`. Installed iPhone builds and the Shortcut talk to Supabase directly, so the move does not break them.

All three Vercel projects belong to the one Vercel account that owns `nett`. Functions run in `bom1`, next to the Supabase project (Mumbai).

## 2. What each host may hold

- **Cookies are host-only.** No cookie sets `Domain` (true today: `lib/supabase/server.ts` sets none), so a session on `app.nettsavings.com` is never sent to the website or the MCP host. The cutover adds a test that holds the web app's auth cookies to it.
- **The old host keeps `/.well-known/`.** Every other path on `nett-ledger.vercel.app` redirects; its Apple app site association keeps answering for the old bundle until that build is deleted from the phone, because iOS refuses an association behind a redirect.
- **The website has no sign-in and no data.** It reads no session, sets no auth cookie, holds no key, and links to the app for anything that needs an account. Its news form calls the `news` Edge Function ([email.md](email.md#news-who-gets-it-and-where-each-step-runs-d-176)).
- **The MCP host** reads only the `Authorization` header (§8.3 of ARCHITECTURE.md). It serves its own RFC 9728 metadata.

## 3. Sign-in, links and passkeys after the move

| Setting                    | Value                                                                                                                                                                                                                                                   |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Supabase Auth Site URL     | `https://app.nettsavings.com`                                                                                                                                                                                                                           |
| Redirect allow-list        | `https://app.nettsavings.com/**`, `nett://auth/callback`                                                                                                                                                                                                |
| OAuth consent page         | `/oauth/consent` on the Site URL                                                                                                                                                                                                                        |
| Passkey relying party id   | `app.nettsavings.com`, origin `https://app.nettsavings.com`                                                                                                                                                                                             |
| Sign in with Apple (web)   | Services ID `com.nettsavings.app.web`, website domain `qvyiwmqswyertmqhqugc.supabase.co`, return URL `https://qvyiwmqswyertmqhqugc.supabase.co/auth/v1/callback`; Supabase's Apple provider lists `com.nettsavings.app.web`, then `com.nettsavings.app` |
| Google sign-in             | Web client: origin `https://app.nettsavings.com`, redirect the Supabase callback above; iOS client for `com.nettsavings.app`; both ids in Supabase's Google provider, the web client first                                                              |
| iPhone associated domains  | `applinks:app.nettsavings.com`, `webcredentials:app.nettsavings.com`                                                                                                                                                                                    |
| Apple app site association | Served by the web app on `app.nettsavings.com` for `FMS4W53T57.com.nettsavings.app`                                                                                                                                                                     |
| Functions' `NETT_APP_URL`  | `https://app.nettsavings.com`                                                                                                                                                                                                                           |

- **Passkeys are enrolled again.** A passkey is bound to its relying party id, so passkeys made for `nett-ledger.vercel.app` stop working. There are no active users, so nobody is locked out; after the move the shell offers a passkey after the first code or link sign-in, as it does today.
- **The `nettledger.com` preparation is removed everywhere it exists:** the hosts in the iPhone app's configuration and entitlements, their tests and docs.

## 4. The iPhone app's identifiers

| What                | Value                                              |
| ------------------- | -------------------------------------------------- |
| App bundle id       | `com.nettsavings.app`                              |
| Widgets extension   | `com.nettsavings.app.widgets`                      |
| Share extension     | `com.nettsavings.app.share`                        |
| App group           | `group.com.nettsavings.app`                        |
| Keychain group      | `$(AppIdentifierPrefix)com.nettsavings.app.shared` |
| APNs topic          | `com.nettsavings.app`                              |
| Apple team          | `FMS4W53T57`                                       |
| Name under the icon | Nett                                               |

The same id becomes the Android package name later. The new bundle is a different app on the phone: the old build keeps working beside it until the new one is signed in and checked.

## 5. DNS (Cloudflare)

DNS is on Cloudflare. Exact values come from Vercel's and Resend's dashboards when each domain is added; the shape is:

| Name                     | Type    | Points at                        | For                          |
| ------------------------ | ------- | -------------------------------- | ---------------------------- |
| `nettsavings.com`        | A       | Vercel                           | Website                      |
| `www`                    | CNAME   | Vercel                           | Website (redirect)           |
| `app`                    | CNAME   | Vercel                           | Web app                      |
| `mcp`                    | CNAME   | Vercel                           | MCP server                   |
| `nettsavings.com`        | MX      | Cloudflare Email Routing         | `support@`, `hello@` forward |
| `mail` (sending records) | TXT, MX | Resend                           | Sign-in email                |
| `news` (sending records) | TXT, MX | Resend                           | News email                   |
| `_dmarc`                 | TXT     | `v=DMARC1; p=none`, then tighter | Every sender                 |

Vercel records stay DNS-only (grey cloud) so Vercel can issue certificates.
