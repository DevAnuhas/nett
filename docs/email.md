# Sign-in email

Nett signs in with a 6-digit code from one email (D-046). This page covers what that email is,
how its settings reach the hosted project, and how to move it from Supabase's built-in mailer to
custom SMTP when the owner is ready. **Custom SMTP is prepared, not switched on.**

## Today: the built-in mailer

Production auth config, read 3 Dec 2026:

| Setting                 | Value | Meaning                                                            |
| ----------------------- | ----- | ------------------------------------------------------------------ |
| `rate_limit_email_sent` | 2     | sign-in emails per hour, **project-wide** (every address together) |
| `smtp_max_frequency`    | 60    | seconds before the **same address** may get another email          |
| `mailer_otp_length`     | 6     | digits in the code (was 8; the push below sets 6)                  |
| `mailer_otp_exp`        | 900   | seconds a code works: 15 minutes, as the email says (was 3600)     |

The built-in mailer also delivers only to members of the Supabase organisation. That is why the
end-to-end journeys never send email: they mint the same code through the Admin API
(`generate_link` returns `email_otp`).

When Supabase refuses a send, the sign-in screen says which limit it was and when trying again
will work: the real seconds for the same address, and for the hourly limit the oldest send in the
last hour (from Nett's own log, `nett.auth_email_sends`, which holds no address and no user) plus
one hour.

## The email and its settings

- Templates: `supabase/templates/magic-link.html` (existing account) and
  `supabase/templates/confirmation.html` (first sign-in). The code is big, the one-tap link is
  underneath, and the 15 minutes are stated. Inline styles only, and no text or background
  colours, so dark-mode mail clients keep a readable pair.
- Subjects carry the code (`{{ .Token }} is your Nett sign-in code`), so it shows in the
  notification and iOS can offer it as AutoFill from Mail.
- Local Supabase reads all of it from `supabase/config.jsonc` (`auth.email`).
- The hosted project gets the same values from the same files:

  ```sh
  # SUPABASE_ACCESS_TOKEN first, by private prompt (see "Secrets" below), never on the command line
  SUPABASE_PROJECT_REF=… bun scripts/auth/push-email-config.ts          # dry run: prints a diff
  SUPABASE_PROJECT_REF=… bun scripts/auth/push-email-config.ts --apply  # writes
  ```

  It PATCHes only `mailer_otp_length`, `mailer_otp_exp`, `mailer_subjects_magic_link`,
  `mailer_subjects_confirmation`, `mailer_templates_magic_link_content` and
  `mailer_templates_confirmation_content` (`PATCH /v1/projects/{ref}/config/auth`), and every dry
  run also prints the current limits (`rate_limit_email_sent`, `smtp_max_frequency`,
  `rate_limit_otp`, `rate_limit_verify`, …).

## What custom SMTP changes

- **Mail reaches any address**, not only the organisation's members.
- **The hourly limit can go up.** With custom SMTP, `rate_limit_email_sent` is ours to set; the
  script sets 30 an hour. The per-address 60 seconds stay.
- **Mail comes from your own domain**, signed with DKIM, which helps it land in the inbox.

## Quickest options (pick one; nothing is switched on until you provide it)

The built-in mailer allows 2 sign-in emails an hour, project-wide, and the email can carry only the link (D-046). Any of these lifts both limits. The script sets the server for you; you supply only the sender and a secret.

**Never paste a password or key into chat.** Nett asks for it in a private prompt, and it goes straight to Supabase.

### Secrets: a private prompt, never the command line

A secret typed into a command line stays in your shell history (`~/.zsh_history`). Read each one
into the environment with a prompt that shows nothing and records nothing, then run the commands
below without it. In zsh (the macOS default):

```sh
read -rs "SUPABASE_ACCESS_TOKEN?Supabase access token: "; echo; export SUPABASE_ACCESS_TOKEN
read -rs "NETT_SMTP_APP_PASSWORD?App password: "; echo; export NETT_SMTP_APP_PASSWORD   # Gmail or Zoho
read -rs "RESEND_API_KEY?Resend API key: "; echo; export RESEND_API_KEY                 # Resend
```

In bash, `read -rsp 'App password: ' NETT_SMTP_APP_PASSWORD; echo; export NETT_SMTP_APP_PASSWORD`.
Close the terminal when you are done, and the secrets go with it. The script never prints them.

### A. Gmail app password: fastest, no domain needed

1. In your Google account, turn on **2-Step Verification** (myaccount.google.com → Security).
2. Open **myaccount.google.com/apppasswords**, create an app password named "Nett", and keep the 16 letters.
3. **Provide:** the Gmail address to send from, and the app password.
4. **Limits:** a personal Gmail account sends about 500 messages a day. Sign-in mail comes from that Gmail address.

```sh
# NETT_SMTP_APP_PASSWORD (the 16 letters) and SUPABASE_ACCESS_TOKEN by private prompt first
NETT_SMTP_PROVIDER=gmail NETT_SMTP_SENDER=<gmail address> \
SUPABASE_PROJECT_REF=… bun scripts/auth/push-email-config.ts --smtp   # dry run
```

### B. Zoho Mail, from an address on your own domain

1. **Prerequisite:** a Zoho Mail mailbox on your domain whose plan allows SMTP from other apps. Check your plan: the Forever Free plan may not include it.
2. In **accounts.zoho.com → Security → App Passwords**, create one named "Nett".
3. **Find your Zoho data centre's SMTP host.** It's one of `smtp.zoho.com`, `smtp.zoho.eu`, `smtp.zoho.in`, `smtp.zoho.com.au` or `smtp.zoho.jp`; match the domain you sign in to Zoho on.
4. **Provide:** the sender address, the app password and the host.
5. **DNS:** if the mailbox already sends mail, its SPF and DKIM are set. Confirm DKIM shows as verified in Zoho Mail's admin console.

```sh
# NETT_SMTP_APP_PASSWORD and SUPABASE_ACCESS_TOKEN by private prompt first
NETT_SMTP_PROVIDER=zoho NETT_SMTP_HOST=smtp.zoho.com NETT_SMTP_SENDER=<you@your-domain> \
SUPABASE_PROJECT_REF=… bun scripts/auth/push-email-config.ts --smtp   # dry run
```

### C. Resend with your own domain

Best deliverability. It needs DNS records; see below.

### Then, for any of them

1. `--smtp --apply` switches the sender on and raises the hourly limit to 30 (`NETT_SMTP_EMAILS_PER_HOUR`).
2. `--templates` (dry run), then `--templates --apply`, puts the 6-digit code in the email (D-046).
3. Ask for a sign-in on your phone, and check the email arrives with the code.
4. Set `NETT_EMAIL_CODES=on` in Vercel and `E2E_EMAIL_CODES=on` as a GitHub repo variable, then redeploy.
5. With templates changeable, the email's link can stop being Supabase's `/verify` (which hands a session to whoever fetches it first). That needs a Nett page built with the template change (D-046, "When custom SMTP lands"): its GET reveals nothing about the token hash, its POST verifies the hash through Supabase, and the session then goes through the same "Continue as" step as today. Do not point templates at `/auth/confirm`: it is retired and only redirects to sign-in.

## Resend, the default choice

Read from [resend.com/pricing](https://resend.com/pricing) on 3 Dec 2026:

- **Free:** $0 a month, 3,000 emails a month, **100 emails a day**, 3 domains, SMTP relay
  included. The API's per-second rate limit is set per team and is the same on every plan.
- **Pro:** $20 a month, 50,000 emails a month, no daily limit.

Free is plenty for one person's sign-ins. Its 100-a-day cap is the real ceiling, whatever
`rate_limit_email_sent` says.

## What the owner must provide

1. **A domain you control**, where you can add DNS records. `nett-ledger.vercel.app` cannot take
   records (it is Vercel's domain), so this has to be your own, for example `example.com`.
2. **A Resend account and API key** (`re_…`) that may send from that domain.
3. **The sender address** on that domain, for example `nett@example.com`.
4. **The DNS records Resend issues** when you add the domain. Copy the names and values exactly
   from Resend's dashboard (they are made for your domain):
   - **DKIM:** a TXT record (Resend names it, typically under `_domainkey`).
   - **SPF:** a TXT record on the sending subdomain Resend chooses.
   - **MX:** on the same sending subdomain (bounce and complaint feedback).
   - **DMARC (optional):** a TXT record at `_dmarc.<your domain>`, for example `v=DMARC1; p=none;`.

   Wait until Resend shows the domain as verified.

## Switch on

```sh
# RESEND_API_KEY and SUPABASE_ACCESS_TOKEN by private prompt first ("Secrets" above)
NETT_SMTP_SENDER=nett@example.com SUPABASE_PROJECT_REF=… \
bun scripts/auth/push-email-config.ts --smtp            # dry run; the key is never printed
# … then the same with --smtp --apply
```

This sets `smtp_host` `smtp.resend.com`, `smtp_port` 465 (TLS from the start), `smtp_user`
`resend`, `smtp_pass` (the API key), `smtp_admin_email` (the sender), `smtp_sender_name` `Nett`
(`NETT_SMTP_SENDER_NAME` to change it) and `rate_limit_email_sent` 30 (`NETT_SMTP_EMAILS_PER_HOUR`).
It sends the template keys too, so templates and SMTP always change together.

Then sign in on the phone: the code should arrive from your domain, and the message headers
should show `dkim=pass`.

## Roll back

- In the Supabase dashboard, **Authentication → Emails → SMTP Settings**, turn off **Enable custom
  SMTP**. Sign-in emails go back to the built-in mailer (and its 2 an hour, members only). The
  script does not script this step.
- The dry run printed the values before the change. Set `rate_limit_email_sent` back to them if
  the dashboard does not.
- Revoke the Resend API key in Resend if it is no longer used.

Nothing in the app changes either way: it reads the limits from Supabase's answers.

## Email codes are off until this is done (D-046)

On the free tier, Supabase does not allow template changes with the built-in mailer, so the live sign-in email carries only a link, and the code step stays off (`NETT_EMAIL_CODES` unset).

After SMTP is switched on:

1. `bun scripts/auth/push-email-config.ts --templates` (dry run), then add `--apply`.
2. Request a code for an inbox you own and check that the email shows it.
3. Set `NETT_EMAIL_CODES=on` in Vercel and `E2E_EMAIL_CODES=on` as a GitHub repo variable, then redeploy.

## Senders on nettsavings.com (D-158)

Nett's own domain is `nettsavings.com`, and mail is sent through Resend on the owner's account (owner decision, 10 Dec 2026). Three kinds of mail, kept apart so one can never spoil the others' reputation:

| Mail                   | From                                   | Sent by                                                                           | Resend key                                   |
| ---------------------- | -------------------------------------- | --------------------------------------------------------------------------------- | -------------------------------------------- |
| Sign-in (codes, links) | `Nett <sign-in@mail.nettsavings.com>`  | Supabase Auth custom SMTP, Resend relay                                           | sending only, restricted to `mail.`          |
| News                   | `Nett <news@news.nettsavings.com>`     | The `news` Edge Function (confirmations, welcome, tips); Resend Broadcasts (news) | full access, a function secret only          |
| Replies and support    | `support@` and `hello@nettsavings.com` | Cloudflare Email Routing to the owner's inbox                                     | none: Cloudflare forwards, nothing is stored |

- **The forwarding address is never in the repository.** It is set in Cloudflare only.
- **Sign-in mail** follows the plan above: the branded templates, email codes switched on, and links that a scanner cannot spend (a GET shows a button and reveals nothing; only the POST verifies, D-046).

### News: who gets it, and where each step runs (D-176)

| Step                   | Runs in                                                                   | Does                                                                                                                                            |
| ---------------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Footer signup          | The website's form → `news` function `POST /news/subscribe`               | Stores a pending signup in Nett's database (not in Resend), sends one confirmation email                                                        |
| Confirmation           | The website's `/news/confirm` page → `news` function `POST /news/confirm` | The GET shows a button and reveals nothing; the POST subscribes: records consent, creates the Resend contact                                    |
| Onboarding's save step | The use-case that saves the account (web and app API)                     | Records consent with the account (box ticked by default, `NEWS_OPT_IN_DEFAULT`); no confirmation email, because sign-in just proved the address |
| Settings switch        | The same use-cases                                                        | Records consent or its withdrawal                                                                                                               |
| Sync to Resend         | The hourly jobs (`jobs` function, D-180)                                  | Creates or updates contacts from the consent records: the address, bank codes, setup progress (codes of the steps done)                         |
| Welcome and tips       | `news` function                                                           | Welcome after the first subscribe (the save step, Settings or the footer), then tips by bank picks and what is left to set up                   |
| Unsubscribe in Resend  | Resend webhook → `news` function (signature checked)                      | Records the withdrawal, so Settings never shows a stale switch                                                                                  |

- **The website holds no key and no data.** It renders the form and the confirmation page and calls the `news` function, so nothing on `nettsavings.com` can read a subscriber list (D-150).
- **Nett's database is the consent record:** when, where (footer, onboarding, Settings), the exact wording's version, and every withdrawal. Resend holds only the list it sends to.
- **What reaches Resend:** the email address, the bank codes picked in onboarding and setup progress. Never amounts, salary, payday, balances or anything from the ledger.
- **Every news email** carries Resend's unsubscribe link and one-click `List-Unsubscribe` headers. Sign-in mail never adds anyone to news, and unsubscribing never touches sign-in mail.
- **The footer cannot be used to spam or drain the budget:** it answers the same for new and known addresses, accepts a few signups per address and per IP an hour, and stops sending confirmations at the day's news cap.

### The `news` function's public endpoints

| Call                                     | Body (form or JSON)                                 | Form post answers (303 to nettsavings.com)                         | JSON answers (`Accept: application/json`)                        |
| ---------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------- |
| `POST /functions/v1/news/subscribe`      | `email`, `source=footer`, `consent_version`         | `/news/check-your-email`, `/news/try-tomorrow`, `/news/form-error` | `202 sent`, `429 try_tomorrow`, `400 invalid`, `503 unavailable` |
| `POST /functions/v1/news/confirm`        | `t` (the token from the email)                      | `/news/confirmed`, `/news/link-expired`, `/news/form-error`        | `200 confirmed`, `410 expired`, `503 unavailable`                |
| `POST /functions/v1/news/unsubscribe`    | `u` (in the query or the body)                      | `/news/unsubscribed`, `/news/form-error`                           | `200 unsubscribed`, `400 invalid`, `503 unavailable`             |
| `GET /functions/v1/news/unsubscribe`     | `u` (in the query)                                  | `/news/unsubscribe?u=…` (changes nothing)                          | n/a                                                              |
| `POST /functions/v1/news/resend-webhook` | Resend's event, signature checked over the raw body | n/a                                                                | `200` (`applied`, `duplicate`, `ignored`), `400 invalid`, `401`  |

The answers are the same for a new and an already-subscribed address: both get a pending signup and one confirmation email. CORS allows `https://nettsavings.com` only, and a browser post from any other origin is refused. **The website's forms depend on its `Referrer-Policy: strict-origin-when-cross-origin`** (set and tested in `apps/site`, which arrives with #134; news goes live only after it): a browser's cross-origin form POST carries `Origin: https://nettsavings.com` only under a policy like it. Under `no-referrer` or `same-origin` the browser sends `Origin: null`, which the function refuses as another site's, so the footer, the confirm button and the unsubscribe button would all fail. Tokens are single-use, expire after 7 days, and are stored hashed; a second tap on a spent link says "confirmed" while the person is still subscribed. Bodies are at most 8 KiB (the webhook's 64 KiB). `503 unavailable` means the database or Resend could not be reached: nothing was recorded, and the person can try again.

- **The one-click unsubscribe** (RFC 8058): every news email carries `List-Unsubscribe: <…/functions/v1/news/unsubscribe?u=…>` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click`, and a visible link to the website's `/news/unsubscribe?u=…`, whose button posts the same token. A mail provider's one-click POST (no `Origin`, any body: RFC 8058 asks for multipart) is answered with a plain status, `200 unsubscribed` or `400 invalid` for a token that is not one, and never redirected (§3.1). A GET of the same URL (a mail client opening it in a browser, or a link scanner) changes nothing: it is answered with 303 to the website's `/news/unsubscribe?u=…`, whose button posts the token. The token is the subscriber's id signed with `NEWS_TOKEN_SECRET` (D-190).
- **The website's pages** the answers name: `/news/check-your-email`, `/news/try-tomorrow`, `/news/form-error`, `/news/confirm` (the GET shows a button that posts `t`), `/news/confirmed`, `/news/link-expired`, `/news/unsubscribe` (the GET shows a button that posts `u`) and `/news/unsubscribed`. The forms post from the browser straight to the function, so the per-IP limit sees the visitor's address.
- **Resend's webhook** sends `contact.updated`, `email.bounced` and `email.complained`. An unsubscribe in Resend, a permanent bounce and a complaint record a withdrawal; a temporary bounce is only counted. Resend can never subscribe anyone: consent comes from the person, through Nett.

### The jobs it registers

The hourly `jobs` function (D-180) runs news's jobs with the same key, each with a limit of at most 30 seconds of the run's one 110-second deadline (the deletion follow-ups first; a job still running at its limit is recorded as timed out and the run moves on):

| Job                     | Does                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `news.sync_contacts`    | Makes Resend hold what each due subscriber's record says, by [the sync's contract](#the-syncs-contract): nothing, or only changed properties, when Nett knows what Resend holds; otherwise a full push by address that also removes every other contact Nett stored for the subscriber. A bounded check each run finds accounts whose bank codes or setup steps changed. A confirmation and an unsubscribe also sync at once; whatever they cannot finish, this job does. |
| `news.welcome`          | Sends the welcome once, after the first subscribe (onboarding's save, Settings or the footer), inside the day's cap; over it, the rest wait for the next UTC day. One not sent within 7 days of first being due is given up, whatever kept it. A footer subscriber's welcome has no tips line.                                                                                                                                                                            |
| `news.resend_deletions` | Deletes every contact a deleted account left, once the account is confirmed gone (`resend_contact` follow-ups, D-191): each one Nett stored, by id, and, by address, the contact for each old address not cleaned yet and for the account's address when what Resend held was unknown, unless a live subscriber holds it.                                                                                                                                                 |
| `news.prune`            | Deletes expired pending signups, webhook ids older than 3 days, counters older than 90 days, contact tombstones older than 30 days and remembered Resend withdrawals older than a year, and drops a footer subscriber's address an hour after a definite push once nothing needs it.                                                                                                                                                                                      |

Tips by bank are not written yet: their copy comes first.

### The sync's contract

Nett's record is the truth, and Resend is told it. Two pushes of one subscriber can overlap, a request can land after its answer was lost, and a webhook can come late or never, so the sync (`news/sync.ts`) obeys one rule and never reasons about a particular order of events:

- **Nett plans "nothing" only when it knows what Resend holds:** the last report was a definite success at the subscriber's current sync epoch, for the address and the contact it has now (`@nett/core` `syncPlan`). Then a changed bank code or setup step is pushed alone, by contact id, and `unsubscribed` is never sent.
- **Everything else is unknown** (`synced_state` null, due at once): a push that stopped, timed out or failed without a definite refusal (it may have landed), a report from a push claimed before another reported, a consent change, a merge, an address change, a deleted contact.
- **An unknown subscriber gets a full push by address:**
  - subscribed: the contact for the address is read first, and so is every other contact Nett knows Resend surely held subscribed (below); then the address's contact is made or updated subscribed, with the properties (Resend's upsert by address);
  - withdrawn: the contact for the address is unsubscribed (`PATCH /contacts/{address}`; a 404 means there is nothing to do), and kept, so a Broadcast can never reach it;
  - either way, every other contact Nett stored for the subscriber (one a merge or a push left, an old address's) is deleted unless another subscriber holds it, and so is the contact for each old address an account moved off while a push may have made one there, unless a live subscriber has that address.
- **Every path that changes the address, the stored contact or the state moves `sync_epoch`** (`nett.news_unsettle`), so a push claimed before it reports `stale`, records nothing as known, and the row is due for a full push:

  | Path                                                                                                                                                | Function                                   |
  | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
  | A consent change: onboarding's save, Settings, the one-click unsubscribe, a withdrawal the sync found at Resend                                     | `news_record`                              |
  | A footer confirmation                                                                                                                               | `news_confirm` (through `news_record`)     |
  | A footer subscription joining an account                                                                                                            | `news_adopt_footer`                        |
  | An account's address change (Auth's trigger, which takes the owner's lock first; if it cannot, the row is still left unknown, or the change fails)  | `news_on_auth_user` → `news_readdressed`   |
  | Resend's webhook                                                                                                                                    | `news_apply_event` (through `news_record`) |
  | A deletion removed a contact a subscriber stored                                                                                                    | `news_contact_deleted`                     |
  | Every report of a push (finished, failed or stopped), and a stale one, which also leaves every other subscriber that has the pushed address unknown | `news_finish_sync`, `news_fail_sync`       |

- **A lost answer settles first.** A push that failed without a definite answer holds the subscriber's next push (and the next push of anyone else with that address) until 2 minutes after its report (`settle_until`), so a request Resend finishes late lands before the push that corrects it. This assumes Resend finishes a request within 2 minutes of the answer being lost, or never.
- **Deletions leave a tombstone first** (`news_contact_tombstones`, 30 days): a push that finds or made a contact a deletion is removing does not settle on it, and the next push makes a new one. After the call, whether it landed or not, any subscriber that stored the contact is left unknown.
- **An unsubscribe made at Resend is never undone,** when Nett can tell it is the person's:
  - The webhook withdraws every subscriber the contact is about: those storing it (current or left for cleanup), the one whose push already deleted it (the tombstone names them), those that have its address now, and an account that moved off the address before its push cleaned it (a push whose answer was lost may have made a contact there whose id Nett never learned). The address's withdrawal is remembered a year (`news_address_withdrawals`), so an account that takes the address later is held to it when it is newer than the account's own latest choice.
  - When the webhook is lost, the full push reads before it re-subscribes: the address's contact, the stored contact and the contacts listed in `checked_contacts`, each one Resend surely held subscribed after the person's latest subscribe and Nett's own last unsubscribe (`confirmed_epoch >= doubt_epoch`, `@nett/core` `unsubscribedByPerson`; a merge keeps what each record knew when it is newer than the other record's latest subscribe). One of those found unsubscribed is the person's own act: recorded as their withdrawal, and nothing is re-subscribed.
- **The one gap:** the webhook is lost and Nett cannot tell the person's unsubscribe from its own, because no push surely confirmed the contact subscribed since the person's latest subscribe in Nett, or a call of Nett's own that changes the contact was still on its way. Then the person's latest choice in Nett stands and the contact is subscribed again. It takes a lost webhook plus a lost or overlapping answer; the model test (below) checks every other case.
- **Account deletion reaches every contact Nett stored**: each one by id as the account's row goes, and by address, 2 minutes on, each old address not cleaned yet and, while what Resend holds is unknown, the account's address (a push whose answer was lost may have made a contact there; D-191).

**The model test** (`packages/server/test/db/news/sync-model.test.ts`) holds the contract: 200 seeded histories of 15 steps (opt in and out from onboarding, Settings and one-click, footer signups and confirmations, address changes including to a footer address, merges, Resend unsubscribes whose webhook is on time, late or lost, account deletions, and pushes, confirmations and job runs whose Resend calls land, land late, are refused, lose their answer or stop), then quiescence, then the checks: Resend's flag equals Nett's state, no subscribed contact for a withdrawn or deleted person or an address no subscriber has, nobody re-subscribed after an unsubscribe at Resend outside the one gap, and no contact left for a deleted account. A failing seed prints its history as a script; histories it once found are kept as fixed cases.

### One daily budget

Resend's free plan allows 100 transactional emails a day, sign-in mail and the news function's confirmations, welcome and tips included (Broadcasts are counted separately); that, not Supabase's hourly limit (30 an hour, so up to 720 a day), is the real ceiling. So the `news` function counts its own sends and stops at 40 a day (`NEWS_DAILY_CAP`), leaving at least 60 for sign-in. Over the cap, the footer says to try again tomorrow and welcome and tip emails wait for the next day. A paid Resend plan (D-177) lifts both.

Days are UTC days, as Resend counts its quota. A send is counted when it is reserved, before Resend is asked; one Resend refused is given back, one whose answer was lost stays counted (D-189).

### Before news goes live

Before `NEWS_SIGNUP_OPEN` or the onboarding box is switched on:

1. **Auth confirms addresses.** `GET https://<project ref>.supabase.co/auth/v1/settings` shows `mailer_autoconfirm: false` (read so on 10 Dec 2026). Consent, the footer merge and confirm-to-account trust `email_confirmed_at` (D-188).
2. **Resend for real:** one contact created, one email sent and one webhook delivery received, to a test address, with the `banks` and `setup` contact properties created first.
3. **The welcome and the confirmation** read well in Gmail and Outlook, light and dark.
4. **The per-IP limit sees the real address, and only that** (D-189: nothing Supabase publishes says which header a client cannot forge). The check compares the keys the function stored, so it catches both ways it can fail: trusting a forged header, and seeing one shared address for everyone. **It costs 3 confirmation sends** from the day's budget: a pending signup is stored only with a send reserved, so no request reaches `news_pending` for free. Use three test addresses you can read, and force IPv4 (`curl -4`) so one network is one address:
   - From one network (a home or office line), post two signups, each to its own test address and each with different forged headers:

     ```sh
     curl -4 https://<project ref>.supabase.co/functions/v1/news/subscribe -H 'Accept: application/json' \
       -H 'CF-Connecting-IP: 203.0.113.7' -H 'X-Forwarded-For: 198.51.100.1' \
       --data-urlencode 'email=<test address 1>' -d source=footer -d consent_version=<the footer's version>
     ```

     and the same for `<test address 2>` with `CF-Connecting-IP: 203.0.113.99` and `X-Forwarded-For: 198.51.100.2, 192.0.2.3`.

   - From a second network (a phone's mobile data), post one for `<test address 3>` with exactly the first request's forged headers.
   - Each answers `202 sent`; leave the three emails unconfirmed. Then, in the project's SQL editor:

     ```sql
     select a.address, p.ip_key
     from (values ('<test address 1>'), ('<test address 2>'), ('<test address 3>')) a (address)
     join nett.news_pending p on p.email_hash = nett.news_email_hash(a.address);
     ```

   - **It passes when** addresses 1 and 2 share one `ip_key` and address 3's differs. Keys 1 and 2 differ (or 1 and 3 match): a forged header is trusted. All three match: the function sees one shared address, not the sender's. Either way the per-IP limit is broken: signups stay closed and `clientIp` (`news/ip.ts`) is fixed first.
   - Delete the three rows after: `delete from nett.news_pending where email_hash in (select nett.news_email_hash(a) from unnest(array['<test address 1>', '<test address 2>', '<test address 3>']) a);`
5. **The footer form** is behind Turnstile (the site's slice; it needs a Turnstile key). This is the footer's real defence against scripted signups; the per-IP limit is a second line (D-189).

### DNS

Each sending subdomain gets the records Resend issues (DKIM on `resend._domainkey.<sub>`, the return path on `send.<sub>`). The apex MX belongs to Cloudflare Email Routing. `_dmarc` starts at `p=none` and tightens once every source passes. Both senders are also registered with Apple (Sign in with Apple for Email Communication), or mail to "Hide my email" addresses is dropped.
