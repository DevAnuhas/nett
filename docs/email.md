# Auth email

Nett signs in with a 6-digit code from one email (D-046). This page covers that email and its
siblings: what each says, how they are made, how they reach the hosted project, and the questions
the owner still has to answer. **Resend is prepared, not switched on** (D-101): production still
uses Supabase's built-in mailer until the cutover in
[workflows/domain-cutover.md](workflows/domain-cutover.md).

> [!CAUTION]
> **Never run `supabase config push` against production.** `supabase/config.jsonc` is the local
> stack: it would set the Site URL and the passkey RP ID to localhost and SMTP to a mail catcher.
> Production auth settings change only through `scripts/auth/cutover.ts` or
> `scripts/auth/push-email-config.ts`, dry run first.

## Today: the built-in mailer

Production auth config, read 3 Dec 2026:

| Setting                 | Value | Meaning                                                            |
| ----------------------- | ----- | ------------------------------------------------------------------ |
| `rate_limit_email_sent` | 2     | sign-in emails per hour, **project-wide** (every address together) |
| `smtp_max_frequency`    | 60    | seconds before the **same address** may get another email          |
| `mailer_otp_length`     | 6     | digits in the code                                                 |
| `mailer_otp_exp`        | 900   | seconds a code works: 15 minutes, as the email says                |

The built-in mailer delivers only to members of the Supabase organisation, about 2 an hour, and on
the free tier its templates cannot change: the live email carries only Supabase's `/verify` link,
and the code step stays off (`NETT_EMAIL_CODES` unset, D-046). When Supabase refuses a send, the
sign-in screen says which limit it was and when trying again will work.

## The emails (D-101)

Every email Supabase can send for this project, generated from one module:

| Supabase template   | File                                 | Subject                                       | Link `type`    |
| ------------------- | ------------------------------------ | --------------------------------------------- | -------------- |
| Magic link          | `supabase/templates/magic-link.html` | `{{ .Token }} is your Nett sign-in code`      | `email`        |
| Confirm signup      | `confirmation.html`                  | `{{ .Token }} is your Nett code`              | `email`        |
| Reset password      | `recovery.html`                      | `{{ .Token }} is your Nett sign-in code`      | `recovery`     |
| Invite user         | `invite.html`                        | `{{ .Token }} is your Nett invite code`       | `invite`       |
| Change email        | `email-change.html`                  | `{{ .Token }} confirms your new Nett address` | `email_change` |
| Reauthentication    | `reauthentication.html`              | `{{ .Token }} is your Nett confirmation code` | (no link)      |
| Notification emails | none                                 | all off (Supabase's default)                  |                |

- **Each shows the code big** and, but for reauthentication, a mint button to
  `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=<type>`, plus `&via=app` when the
  iPhone app asked for the email (`.RedirectTo` is `nett://auth/callback`). On the web that page
  verifies only on a tap (D-102); with `via=app` it opens the iPhone app instead (D-103).
- **Design:** Deep forest with the mint button and dark text on it; tables, inline styles and a
  `bgcolor` on every cell, so it stays readable in clients that drop or invert colours. No `<style>`,
  no images, no web fonts, no written domain.
- **Changing one:** edit `scripts/auth/email-templates.ts` (words, design, link), run
  `bun scripts/auth/write-email-templates.ts`, and keep `auth.email.template.*.subject` in
  `config.jsonc` in step. `packages/core/test/scripts/email-templates.test.ts` fails on a committed
  file that differs, a missing code or link, a `/verify` link, an outside URL, or a lower-case
  "nett".
- **Locally** custom SMTP is on and points at the stack's mail catcher (Mailpit, `inbucket:1025`), so
  every email goes through GoTrue's custom-SMTP path with these templates and no Resend key. Read them
  in Mailpit's web UI on the `local_smtp` port; journey J18 reads them through its API
  (`E2E_MAIL_CATCHER_URL`).

## The limits (D-105)

Resend's free plan allows 100 emails a UTC calendar day and 3,000 a month. GoTrue counts
`rate_limit_email_sent` in fixed one-hour windows from its own start, only while email confirmations
are on, and restarts with every auth config change. So the cutover sets **3 an hour**: at most 78 a
UTC day and 2,328 a month, allowing one restart a day, and `mailer_autoconfirm` false so the limit
applies at all. Locally the limit is 1,000 so the journeys never meet it.

## Switching to Resend

The owner's steps (domain, DNS, Resend, the key) and the one command that switches auth over are in
[workflows/domain-cutover.md](workflows/domain-cutover.md). In short:

```sh
# SUPABASE_ACCESS_TOKEN and RESEND_API_KEY by private prompt first ("Secrets" below)
SUPABASE_PROJECT_REF=… NETT_SMTP_SENDER=hello@nettledger.com bun scripts/auth/cutover.ts   # dry run
… bun scripts/auth/cutover.ts --apply --before-file ~/nett-cutover/before.json
```

It sets Resend SMTP (`smtp.resend.com`, port 465 with TLS from the start, user `resend`, the API key
as password), every subject and template, the limits, the Site URL, the redirect allow-list and the
passkey origins in one change, and reads them back (D-106). Then `NETT_EMAIL_CODES=on` in Vercel
and `E2E_EMAIL_CODES=on` as a GitHub repo variable.

`scripts/auth/push-email-config.ts` still pushes the code settings alone (and keeps its Gmail and
Zoho presets), but Resend is the owner's choice and the cutover is the way in.

## Secrets: a private prompt, never the command line

A secret typed into a command line stays in your shell history (`~/.zsh_history`). Read each one
into the environment with a prompt that shows nothing and records nothing. In zsh (the macOS
default):

```sh
read -rs "SUPABASE_ACCESS_TOKEN?Supabase access token: "; echo; export SUPABASE_ACCESS_TOKEN
read -rs "RESEND_API_KEY?Resend API key: "; echo; export RESEND_API_KEY
```

In bash, `read -rsp 'Resend API key: ' RESEND_API_KEY; echo; export RESEND_API_KEY`. Close the
terminal when you are done, and the secrets go with it. The scripts never print them: every secret
a run holds is redacted from its output, error messages included. The Resend key ends up stored only
in Supabase (the project's SMTP password); it is never in the repo, a file, Vercel or chat.

## What is proven, and what is not yet

- **Proven on a local stack** (GoTrue v2.199.0, 4 Dec 2026): all six emails go out through custom
  SMTP with these templates, subjects and sender "Nett"; `verifyOtp` takes each link's hash with its
  type; a used link answers `403 otp_expired`; Go's own `html/template` renders the committed files
  with `&via=app` exactly when the redirect is the app's.
- **Needs the real key and domain:** that Resend accepts the login and delivers, DKIM, SPF and DMARC
  passing, inbox placement, how Gmail, Outlook and Apple Mail render the design, and the hosted
  project accepting every key. The runbook's checks cover them.

## Questions for the owner

Wording (D-101). Lines kept from the old templates are not listed; these are new:

1. **Button labels:** "Open the sign-in link" (sign-in, first sign-in, recovery), "Accept the
   invite", "Confirm the change". And the line above the button: "Or, on the device you are signing
   in on:" (email change: "Or, on the device you asked from:").
2. **Invite:** heading "You are invited to Nett"; "Type this code into Nett to accept and sign in
   for the first time."; footer "Not expecting this? Ignore this email. No account is used without
   the code."; subject "`CODE` is your Nett invite code".
3. **Email change:** heading "Confirm your new address"; "Nett was asked to move this account from
   `old` to `new`. This code confirms it."; footer "Did not ask for this? Ignore this email. The
   address changes only once both the old and the new address confirm."; subject "`CODE` confirms
   your new Nett address".
4. **Reauthentication:** heading "Confirm it is you"; "Type this code into Nett to confirm it is
   you."; footer "Did not ask for this? Ignore this email. Nothing changes without the code.";
   subject "`CODE` is your Nett confirmation code".
5. **Recovery** reuses the sign-in email's words: Nett has no passwords, so recovery signs in.
6. **On /auth/confirm:** "Tap Continue to use the link from your email. Nothing is used up until
   you do." and, after the first half of an email change, "This address is confirmed. To finish the
   change, open the link in the email sent to your other address."
7. **Passkeys at an address the browser can't use them** (D-104): "This browser can't use your
   passkey at this address yet. Sign in with an email code instead." and, in Settings, "This browser
   can't add a passkey at this address yet."

Sender and design:

8. **The sender:** `Nett <hello@nettledger.com>` (replies reach a person) or
   `Nett <no-reply@nettledger.com>` (says none will), or another address; the name "Nett".
9. **Always Deep forest,** or follow the reader's light mode with the light palette?
10. **Two taps on /auth/confirm** (Continue, then Continue as <address>). One tap is possible with
    the address in the link (`&email=`), which puts it in server logs and mail scanners.
11. **An "email changed" notification** to the old address (Supabase has one, off by default)?
12. **The limit:** 3 an hour (a day of sign-in emails fits Resend's free 100), or 1 (also fits a day
    of nothing but email changes, which send two each; 2 would reach 104)?
13. **The canonical address:** `nettledger.com` (recommended) or `www.nettledger.com`; the other
    redirects.
14. **DMARC:** start at `p=none`; when to tighten. **Resend's region** for the domain.
