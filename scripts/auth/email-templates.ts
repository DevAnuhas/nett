/**
 * Every auth email Supabase sends for Nett (D-101): one design, one table of words. The HTML files
 * in `supabase/templates/` are generated from here (`bun scripts/auth/write-email-templates.ts`) and
 * a test fails when a committed file differs from what this module renders. Pure.
 *
 * GoTrue renders the files with Go's `html/template` (checked in its v2.199.0 source,
 * `internal/mailer/templatemailer`), so `{{ .Email }}` and friends are escaped for where they sit.
 *
 * Design: the app's "Deep forest" (D-051) with the mint, and dark text on the mint button. Email
 * clients differ wildly, so the design leans only on what they all keep: tables, inline styles and
 * `bgcolor` attributes. Every cell that holds text carries its own background as an attribute and
 * as a style, so text never lands on a background a client threw away; a client that strips every
 * colour falls back to its own black on white, and one that inverts colours (Gmail's dark mode)
 * keeps the contrast. No `<style>` block, no images, no web fonts, no hard-coded domain.
 */

/** The Deep forest palette, copied from `apps/web/src/styles/tokens.css` (`.dark`); a test pins it. */
export const EMAIL_PALETTE = {
  canvas: '#070c0a',
  surface: '#0e1512',
  sunken: '#141d19',
  line: '#1e2923',
  text: '#e8efea',
  text2: '#a9b6ae',
  mint: '#86e3a8',
  onMint: '#06130c',
} as const;

/** The emails GoTrue can send for this project (config.jsonc `auth.email.template.<key>`). */
export const AUTH_EMAIL_KEYS = [
  'magic_link',
  'confirmation',
  'recovery',
  'invite',
  'email_change',
  'reauthentication',
] as const;
export type AuthEmailKey = (typeof AUTH_EMAIL_KEYS)[number];

/** One value per email, built key by key (typed, no casts). */
export function perEmail<T>(value: (key: AuthEmailKey) => T): Record<AuthEmailKey, T> {
  return {
    magic_link: value('magic_link'),
    confirmation: value('confirmation'),
    recovery: value('recovery'),
    invite: value('invite'),
    email_change: value('email_change'),
    reauthentication: value('reauthentication'),
  };
}

/**
 * The `type` /auth/confirm hands to `verifyOtp` with the link's token hash, per email (GoTrue's
 * `verifyTokenHash`): `email` finds a sign-in (recovery token) or a first sign-in (confirmation
 * token) alike; an invite and an email change have their own. Reauthentication carries no link:
 * its code confirms a sensitive change and is never verified by `verifyOtp`.
 */
export const LINK_TYPES = {
  magic_link: 'email',
  confirmation: 'email',
  recovery: 'recovery',
  invite: 'invite',
  email_change: 'email_change',
  reauthentication: null,
} as const satisfies Record<AuthEmailKey, string | null>;

export type LinkType = Exclude<(typeof LINK_TYPES)[AuthEmailKey], null>;

/** What one email says. Lines marked new in docs/email.md are the owner's to word (D-101). */
export interface AuthEmailWords {
  file: string;
  subject: string;
  /** The document title (a few clients show it). */
  title: string;
  heading: string;
  lead: string;
  /** The line under the code. */
  expiry: string;
  /** The line above the button; null when the email carries no link. */
  linkLead: string | null;
  linkLabel: string | null;
  footer: string;
  /** Why this email exists, for the file's own comment. */
  about: string;
}

const EXPIRY = 'It expires in 15 minutes and works once.';
const ON_THIS_DEVICE = 'Or, on the device you are signing in on:';

export const AUTH_EMAILS: Record<AuthEmailKey, AuthEmailWords> = {
  magic_link: {
    file: 'magic-link.html',
    subject: '{{ .Token }} is your Nett sign-in code',
    title: 'Your Nett sign-in code',
    heading: 'Your sign-in code',
    lead: 'Type this code into Nett to sign in.',
    expiry: EXPIRY,
    linkLead: ON_THIS_DEVICE,
    linkLabel: 'Open the sign-in link',
    footer: 'Did not ask to sign in? Ignore this email. Nobody can sign in without the code.',
    about: 'Sign-in for an existing account (Supabase "Magic link").',
  },
  confirmation: {
    file: 'confirmation.html',
    subject: '{{ .Token }} is your Nett code',
    title: 'Your Nett code',
    heading: 'Welcome to Nett',
    lead: 'Type this code into Nett to finish signing in for the first time.',
    expiry: EXPIRY,
    linkLead: ON_THIS_DEVICE,
    linkLabel: 'Open the sign-in link',
    footer: 'Did not ask for this? Ignore this email. No account is made without the code.',
    about: 'First sign-in, which also confirms the address (Supabase "Confirm signup").',
  },
  recovery: {
    file: 'recovery.html',
    subject: '{{ .Token }} is your Nett sign-in code',
    title: 'Your Nett sign-in code',
    heading: 'Your sign-in code',
    lead: 'Type this code into Nett to sign in.',
    expiry: EXPIRY,
    linkLead: ON_THIS_DEVICE,
    linkLabel: 'Open the sign-in link',
    footer: 'Did not ask to sign in? Ignore this email. Nobody can sign in without the code.',
    about:
      'Supabase "Reset password". Nett has no passwords, but Auth sends this to anyone who asks its API, so it signs in like the sign-in email.',
  },
  invite: {
    file: 'invite.html',
    subject: '{{ .Token }} is your Nett invite code',
    title: 'Your Nett invite',
    heading: 'You are invited to Nett',
    lead: 'Type this code into Nett to accept and sign in for the first time.',
    expiry: EXPIRY,
    linkLead: ON_THIS_DEVICE,
    linkLabel: 'Accept the invite',
    footer: 'Not expecting this? Ignore this email. No account is used without the code.',
    about: 'Supabase "Invite user": only from the dashboard or the Admin API.',
  },
  email_change: {
    file: 'email-change.html',
    subject: '{{ .Token }} confirms your new Nett address',
    title: 'Confirm your new Nett address',
    heading: 'Confirm your new address',
    lead: 'Nett was asked to move this account from {{ .Email }} to {{ .NewEmail }}. This code confirms it.',
    expiry: EXPIRY,
    linkLead: 'Or, on the device you asked from:',
    linkLabel: 'Confirm the change',
    footer:
      'Did not ask for this? Ignore this email. The address changes only once both the old and the new address confirm.',
    about:
      'Supabase "Change email address": one email to each address, each with its own code (secure email change, both must confirm).',
  },
  reauthentication: {
    file: 'reauthentication.html',
    subject: '{{ .Token }} is your Nett confirmation code',
    title: 'Your Nett confirmation code',
    heading: 'Confirm it is you',
    lead: 'Type this code into Nett to confirm it is you.',
    expiry: EXPIRY,
    linkLead: null,
    linkLabel: null,
    footer: 'Did not ask for this? Ignore this email. Nothing changes without the code.',
    about: 'Supabase "Reauthentication": a code only, for a sensitive change. It carries no link.',
  },
};

/**
 * Where the iPhone app asks Auth to send people back (`signInWithOTP(redirectTo:)`). It must be on
 * the project's redirect allow-list, or Auth falls back to the Site URL and no link is marked.
 */
export const APP_REDIRECT = 'nett://auth/callback';

/**
 * The marker on a link the iPhone app asked for (D-103). The app claims /auth/confirm only with
 * `via=app` (apple-app-site-association), so a sign-in started on the website opens in the browser
 * that asked, even on an iPhone with the app installed, and one started in the app opens the app.
 */
export const APP_MARKER = 'via=app';

/**
 * The link an email carries: Nett's own /auth/confirm on the Site URL (so it is right before and
 * after the domain moves), with the token hash and the type `verifyOtp` needs, and `via=app` when
 * the app asked for the email (`.RedirectTo`, the allow-listed redirect it passed; a Go template
 * `if eq` with a raw-string literal, so no quote sits inside the attribute). `&amp;` because it
 * sits in an HTML attribute; clients hand the browser `&`.
 */
export function confirmLinkTemplate(type: LinkType): string {
  return `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&amp;type=${type}{{ if eq .RedirectTo \`${APP_REDIRECT}\` }}&amp;${APP_MARKER}{{ end }}`;
}

const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const MONO = "ui-monospace, SFMono-Regular, Menlo, Consolas, 'Courier New', monospace";

/** One table cell with its own background (attribute and style) and inline text styles. */
function cell(background: string, style: string, content: string, indent: string): string {
  return [
    `${indent}<tr>`,
    `${indent}  <td bgcolor="${background}" style="background-color: ${background}; ${style}">`,
    `${indent}    ${content}`,
    `${indent}  </td>`,
    `${indent}</tr>`,
  ].join('\n');
}

function codeBox(indent: string): string {
  const p = EMAIL_PALETTE;
  return [
    `<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse: separate">`,
    `${indent}      <tr>`,
    `${indent}        <td bgcolor="${p.sunken}" style="background-color: ${p.sunken}; border: 1px solid ${p.mint}; border-radius: 12px; padding: 12px 9px 12px 18px; color: ${p.text}; font-family: ${MONO}; font-size: 34px; font-weight: 600; letter-spacing: 0.28em; line-height: 1.2">{{ .Token }}</td>`,
    `${indent}      </tr>`,
    `${indent}    </table>`,
  ].join('\n');
}

function button(href: string, label: string, indent: string): string {
  const p = EMAIL_PALETTE;
  return [
    `<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse: separate">`,
    `${indent}      <tr>`,
    `${indent}        <td bgcolor="${p.mint}" style="background-color: ${p.mint}; border-radius: 10px">`,
    `${indent}          <a href="${href}" style="display: inline-block; padding: 14px 22px; border: 1px solid ${p.mint}; border-radius: 10px; color: ${p.onMint}; font-family: ${FONT}; font-size: 16px; font-weight: 600; line-height: 1.2; text-decoration: none">${label}</a>`,
    `${indent}        </td>`,
    `${indent}      </tr>`,
    `${indent}    </table>`,
  ].join('\n');
}

/** The full HTML of one email, as GoTrue receives it (Go template actions left in place). */
export function renderAuthEmail(key: AuthEmailKey): string {
  const words = AUTH_EMAILS[key];
  const type = LINK_TYPES[key];
  const p = EMAIL_PALETTE;
  const i = '            ';
  const rows = [
    cell(
      p.surface,
      `padding: 28px 28px 24px 28px; color: ${p.text}; font-size: 22px; font-weight: 700; letter-spacing: -0.02em`,
      'Nett',
      i,
    ),
    cell(
      p.surface,
      `padding: 0 28px 6px 28px; color: ${p.text}; font-size: 19px; font-weight: 600`,
      words.heading,
      i,
    ),
    cell(p.surface, `padding: 0 28px 20px 28px; color: ${p.text2}`, words.lead, i),
    cell(p.surface, 'padding: 0 28px 20px 28px', codeBox(i), i),
    cell(p.surface, `padding: 0 28px 24px 28px; color: ${p.text2}`, words.expiry, i),
  ];
  if (type !== null && words.linkLead !== null && words.linkLabel !== null) {
    rows.push(
      cell(p.surface, `padding: 0 28px 10px 28px; color: ${p.text2}; font-size: 14px`, words.linkLead, i),
      cell(p.surface, 'padding: 0 28px 28px 28px', button(confirmLinkTemplate(type), words.linkLabel, i), i),
    );
  }
  rows.push(
    cell(
      p.surface,
      `padding: 16px 28px 28px 28px; border-top: 1px solid ${p.line}; color: ${p.text2}; font-size: 13px`,
      words.footer,
      i,
    ),
  );
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="light dark" />
    <meta name="supported-color-schemes" content="light dark" />
    <title>${words.title}</title>
  </head>
  <!--
    Generated by scripts/auth/email-templates.ts (D-101): edit there, then run
    bun scripts/auth/write-email-templates.ts. ${words.about}
  -->
  <body bgcolor="${p.canvas}" style="margin: 0; padding: 0; background-color: ${p.canvas}">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${p.canvas}" style="border-collapse: collapse; background-color: ${p.canvas}">
      <tr>
        <td align="center" bgcolor="${p.canvas}" style="padding: 32px 16px; background-color: ${p.canvas}">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${p.surface}" style="max-width: 480px; border-collapse: separate; border: 1px solid ${p.line}; border-radius: 16px; background-color: ${p.surface}; font-family: ${FONT}; font-size: 16px; line-height: 1.5">
${rows.join('\n')}
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>
`;
}
