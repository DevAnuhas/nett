# Sign-in email

nett signs in with a 6-digit code from one email (D-046). This page covers what that email is,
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
last hour (from nett's own log, `nett.auth_email_sends`, which holds no address and no user) plus
one hour.

## The email and its settings

- Templates: `supabase/templates/magic-link.html` (existing account) and
  `supabase/templates/confirmation.html` (first sign-in). The code is big, the one-tap link is
  underneath, and the 15 minutes are stated. Inline styles only, and no text or background
  colours, so dark-mode mail clients keep a readable pair.
- Subjects carry the code (`{{ .Token }} is your nett sign-in code`), so it shows in the
  notification and iOS can offer it as AutoFill from Mail.
- Local Supabase reads all of it from `supabase/config.jsonc` (`auth.email`).
- The hosted project gets the same values from the same files:

  ```sh
  SUPABASE_ACCESS_TOKEN=… SUPABASE_PROJECT_REF=… bun scripts/auth/push-email-config.ts          # dry run: prints a diff
  SUPABASE_ACCESS_TOKEN=… SUPABASE_PROJECT_REF=… bun scripts/auth/push-email-config.ts --apply  # writes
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
RESEND_API_KEY=re_… NETT_SMTP_SENDER=nett@example.com \
SUPABASE_ACCESS_TOKEN=… SUPABASE_PROJECT_REF=… \
bun scripts/auth/push-email-config.ts --smtp            # dry run; the key is never printed
# … then the same with --smtp --apply
```

This sets `smtp_host` `smtp.resend.com`, `smtp_port` 465 (TLS from the start), `smtp_user`
`resend`, `smtp_pass` (the API key), `smtp_admin_email` (the sender), `smtp_sender_name` `nett`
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
