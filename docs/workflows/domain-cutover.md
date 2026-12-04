# Domain cutover: nettledger.com and Resend

The steps that move Nett's sign-in email to Resend and its address to nettledger.com, for the owner and Anik. Everything in the repo is prepared and tested locally; **nothing is switched on until Anik relays that the domain is bought and Resend shows it verified.** The reasons are D-101 to D-106 in [DECISIONS.md](../DECISIONS.md); the email itself is in [email.md](../email.md).

> [!CAUTION]
> **Never run `supabase config push` against production.** `supabase/config.jsonc` describes the local stack: pushing it would set the production Site URL to `http://localhost:3000`, the passkey RP ID to `localhost` (every passkey stops working) and SMTP to a mail catcher that does not exist there. Production auth settings change only through `scripts/auth/cutover.ts` (this page) or `scripts/auth/push-email-config.ts`, dry run first.

**Who does what.** The owner buys the domain, creates the Resend account and its key, and adds the DNS records. Anik (or whoever runs releases) does the Vercel settings and runs the command. Secrets are typed into a private prompt, never into chat, a file or a command line.

**What never changes here:** the passkey RP ID (`nett-ledger.vercel.app`, D-104), and the old address, which keeps serving the whole app with no redirect.

## 1. Buy the domain (owner)

1. Buy `nettledger.com` at any registrar. Turn on auto-renew and the registrar lock.
2. Keep the registrar's DNS, or point the domain at Vercel's nameservers. Either works; the records below go wherever DNS lives.

## 2. Add it to Vercel (owner or Anik)

In the Vercel dashboard, scope `anuhas-projects`, project `nett`, **Settings → Domains**:

1. **Add `nettledger.com`** to Production. It is the canonical address (D-103; the owner may choose `www` instead, see the questions in email.md).
2. **Add `www.nettledger.com`** and set it to **redirect to `nettledger.com`** (308).
3. **DNS:** create exactly the records Vercel shows for each (typically an `A` record for the apex and a `CNAME` for `www`). Wait until both show "Valid configuration" and a certificate.
4. **Do not** redirect `nett-ledger.vercel.app` anywhere, do not make `nettledger.com` itself a redirect, and add no redirect rule that covers `/.well-known/`. Apple follows no redirect when it fetches the app site association, and the old address is where every passkey and installed Home Screen app lives.

**Environment variables** (Settings → Environment Variables, Production):

| Variable                    | Value                    | Why                                                                                                                                                                                                                           |
| --------------------------- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_PASSKEY_RP_ID` | `nett-ledger.vercel.app` | The web app tells a browser that cannot use passkeys at nettledger.com (Firefox) to use the email code, and stops offering one there (D-104). Built into the app: redeploy after setting it.                                  |
| `NETT_APP_URL`              | **not set**              | Check it is absent for the web app. When set, share-to-Nett imports and push subscriptions compare each request's Origin with it, so one address would refuse the other's requests. Unset, each request's own origin is used. |

`NETT_EMAIL_CODES` is set in step 7, after the email is proven.

**Redeploy** (`scripts/deploy-web.sh`, [releases.md](releases.md)), then check both addresses serve the well-known files as JSON with no redirect:

```sh
for host in nettledger.com nett-ledger.vercel.app; do
  for file in apple-app-site-association webauthn; do
    curl -sI "https://$host/.well-known/$file" | grep -iE '^(HTTP|content-type|location)'
  done
done
# each: HTTP/2 200 and content-type: application/json, and no location line
```

Apple's CDN refreshes the association on its own schedule (up to a day or more); `curl -s https://app-site-association.cdn-apple.com/a/v1/nettledger.com` shows the copy devices get.

## 3. Resend (owner)

1. Create the Resend account (free plan: 100 emails a UTC day, 3,000 a month; D-105).
2. **Domains → Add Domain:** `nettledger.com`. Pick the region it asks for (an owner question; any works).
3. Add **exactly** the records Resend shows, copied from its page:
   - **DKIM:** a `TXT` record (named like `resend._domainkey`).
   - **SPF:** a `TXT` record on the sending subdomain Resend names (for bounces and complaints).
   - **MX:** on that same subdomain.
   - **DMARC** (recommended): `TXT` at `_dmarc.nettledger.com`, value `v=DMARC1; p=none;` to start. Tightening it later (`quarantine`) is the owner's call.
4. Wait until Resend shows the domain **Verified**.
5. **API Keys → Create API Key:** name `supabase-smtp`, permission **Sending access**, domain **nettledger.com** only. Resend shows the key once. Do not paste it anywhere; it is typed into a private prompt in step 5.
6. Decide the sender address and name (questions in email.md), for example `Nett <hello@nettledger.com>`.

## 4. The go-ahead

The owner tells Anik: the domain is live on Vercel and Resend shows it verified. Not the key: only that it exists.

Also in the Supabase dashboard (**Authentication → URL Configuration → Redirect URLs**), the owner adds `nett://auth/callback` if it is not there yet. Without it, email links the iPhone app asks for carry no `via=app` and open in Safari, not the app (D-103); the cutover's dry run says when it is missing.

## 5. The cutover command (Anik)

From a clean checkout of the released `main`, with `bun install` done. Secrets go into the environment by private prompt (zsh), never on the command line:

```sh
read -rs "SUPABASE_ACCESS_TOKEN?Supabase access token: "; echo; export SUPABASE_ACCESS_TOKEN
read -rs "RESEND_API_KEY?Resend API key: "; echo; export RESEND_API_KEY
export SUPABASE_PROJECT_REF=qvyiwmqswyertmqhqugc
export NETT_SMTP_SENDER=hello@nettledger.com   # the owner's choice of address
export NETT_SMTP_SENDER_NAME=Nett              # the owner's choice of name
```

1. **Dry run** (writes nothing, prints no secret):

   ```sh
   bun scripts/auth/cutover.ts
   ```

   It refuses unless the project's RP ID is `nett-ledger.vercel.app`. Read every change: Resend SMTP, the code settings, six subjects and templates (line by line), 3 emails an hour, confirmations on, secure email change on, the Site URL `https://nettledger.com`, the redirect allow-list (only added to) and the passkey origins (only added to).

2. **Apply**, saving the current values for rollback **outside the repository** (the file must not exist yet):

   ```sh
   mkdir -p ~/nett-cutover
   bun scripts/auth/cutover.ts --apply --before-file ~/nett-cutover/before-$(date +%Y%m%d-%H%M).json
   ```

   It writes once, reads the config back and fails on any key that reads differently. Keep the before-file until the cutover is settled.

3. **If Supabase refuses the passkey origin** (its docs ask for origins under the RP ID; the PATCH is all or nothing, so nothing changed): rerun step 2 with `--without-passkey-origins`. Passkeys then work only on `nett-ledger.vercel.app`; the email code works everywhere.

Close the terminal afterwards: the secrets go with it.

## 6. Check the email (owner)

1. On nettledger.com, sign in with **Email me a code** to an inbox you own.
2. The email: from your sender, subject "`NNNNNN` is your Nett sign-in code", Deep forest with the code big and a mint button. In the message's headers: `dkim=pass`, `spf=pass`, `dmarc=pass`.
3. Type the code: Home. Ask again, and this time tap the button: `nettledger.com/auth/confirm`, **Continue**, then **Continue as <your address>**: Home.
4. In the Home Screen app (the old address), the code works the same.
5. In Resend's dashboard the emails show as delivered.

## 7. Turn the code step on (Anik)

1. Vercel, Production: `NETT_EMAIL_CODES=on`, then redeploy.
2. GitHub repo variable: `E2E_EMAIL_CODES=on`, so the post-deploy journeys run J11's code flow.

## 8. Post-cutover checks

- **Post-deploy journeys** (`e2e-production.yml`) pass, J11's code flow included. J18 never runs there (it needs a local mail catcher).
- **Passkeys at nettledger.com:** Chrome or Edge on a computer, and Safari on an iPhone (iOS 18 or later): **Sign in with a passkey** works with a passkey made before the move. Firefox: it says the browser can't use the passkey at this address and points to the email code. At `nett-ledger.vercel.app`: unchanged everywhere.
- **The iPhone app** (once its build has the entitlements below): a sign-in started in the app opens its email link in the app; one started on the website in Safari stays in Safari.
- **The limit:** a second dry run shows every key unchanged, `rate_limit_email_sent` 3.

## 9. Roll back

- **Auth:** dry run, then apply, from the saved file:

  ```sh
  bun scripts/auth/cutover.ts --rollback ~/nett-cutover/before-….json            # what would change
  bun scripts/auth/cutover.ts --rollback ~/nett-cutover/before-….json --apply
  ```

  Or only some keys, with `--keys`. For example `--keys site_url` sends links back to the old address, and `--keys smtp_host,smtp_port,smtp_user,smtp_admin_email,smtp_sender_name,rate_limit_email_sent` goes back to the built-in mailer. If the dashboard still shows **Authentication → Emails → SMTP Settings → Enable custom SMTP** on after that, turn it off there. Templates stay: their links work on either address.

- **Codes:** if mail stops arriving, unset `NETT_EMAIL_CODES` in Vercel and redeploy, so the screen stops asking for a code.
- **Domain:** leave it attached; the old address never stopped serving. Removing it from Vercel is safe after a `site_url` rollback.
- **Resend:** revoke the key if it is no longer used.

## The iPhone app's entitlements (for the iOS thread)

Associated Domains, for the transition and after it (D-103, D-104):

- `applinks:nettledger.com` and `applinks:nett-ledger.vercel.app`: the app opens `/auth/confirm?token_hash=…&type=…&via=app` (only links it asked for: `signInWithOTP(redirectTo: "nett://auth/callback")`, exactly that string) and `/auth/app/*`.
- `webcredentials:nett-ledger.vercel.app`: the passkey RP ID, which stays.
- `webcredentials:nettledger.com`: harmless now; needed only if the RP ID ever moves.

The app calls `verifyOTP(tokenHash:type:)` with the link's `token_hash` and `type`: `email` for a sign-in or first sign-in, `recovery`, `invite` or `email_change`. The 6-digit code from the same email verifies with the address and the same type (`email` for a sign-in or first sign-in, `email_change` for an email change).
