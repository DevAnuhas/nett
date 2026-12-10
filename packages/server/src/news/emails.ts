/**
 * The `news` function's emails (docs/email.md, D-176): the footer's confirmation and the welcome
 * after the first subscribe (onboarding's save, Settings or the footer). Plain, branded HTML with
 * inline styles and a text twin. Readable in light and dark mail clients: no page or text colour
 * (each client keeps its own readable pair), only the button's mint with its dark ink, which reads
 * on either (the design system's --nett-mint and --nett-on-mint, the same in both themes).
 *
 * Every news email carries the one-click unsubscribe (List-Unsubscribe + List-Unsubscribe-Post,
 * RFC 8058) and a visible link. The confirmation carries neither: it subscribes nobody, and
 * ignoring it is how a person says no.
 *
 * Copy is proposed, for the owner to confirm (docs/email.md). Tips by bank are not written yet.
 * TODO(owner): the tips emails, by bank picks and what is left to set up, once their copy exists.
 */
import { NEWS_TOKEN_TTL_MS } from '@nett/core/news.ts';
import type { OutgoingEmail } from './resend.ts';

/** The news sender's domain (D-158): only its mail is news's to count or withdraw on. */
export const NEWS_DOMAIN = 'news.nettsavings.com';
/** The news sender (D-158). */
export const NEWS_FROM = `Nett <news@${NEWS_DOMAIN}>`;
/** Replies reach a person: Cloudflare forwards hello@ (docs/email.md). */
export const NEWS_REPLY_TO = 'hello@nettsavings.com';

/** Where the links in news emails go. */
export interface NewsLinks {
  /** The website's origin (NEWS_SITE_URL): its /news/confirm and /news/unsubscribe pages. */
  site: string;
  /** The web app's origin (NETT_APP_URL): "Open Nett". */
  app: string;
  /** The `news` function's public URL (…/functions/v1/news): the one-click unsubscribe. */
  functionUrl: string;
}

/** The web app when NETT_APP_URL is unset (docs/domains.md §1). */
const APP_DEFAULT = 'https://app.nettsavings.com';

/** The links from the functions' environment: the website, the web app, and this project's functions. */
export function newsLinks(input: { siteUrl: string; appUrl: string | null; supabaseUrl: string }): NewsLinks {
  return {
    site: trimSlash(input.siteUrl),
    app: trimSlash(input.appUrl ?? APP_DEFAULT),
    functionUrl: `${trimSlash(input.supabaseUrl)}/functions/v1/news`,
  };
}

const MINT = '#86e3a8';
const ON_MINT = '#0e1a14';
const HAIRLINE = '#8c8c86';
const LINK_DAYS = Math.round(NEWS_TOKEN_TTL_MS / 86_400_000);

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function trimSlash(url: string): string {
  return url.replace(/\/+$/u, '');
}

/** The website page that shows a button and posts the token to the `news` function. */
export function confirmLink(links: NewsLinks, token: string): string {
  return `${trimSlash(links.site)}/news/confirm?t=${encodeURIComponent(token)}`;
}

/** The website page that shows a button and posts the unsubscribe token (the visible link). */
export function unsubscribePage(links: NewsLinks, token: string): string {
  return `${trimSlash(links.site)}/news/unsubscribe?u=${encodeURIComponent(token)}`;
}

/** The `news` function's one-click endpoint (RFC 8058): what List-Unsubscribe names. */
export function oneClickLink(links: NewsLinks, token: string): string {
  return `${trimSlash(links.functionUrl)}/unsubscribe?u=${encodeURIComponent(token)}`;
}

interface Layout {
  title: string;
  /** The line inbox previews show. */
  preview: string;
  heading: string;
  paragraphs: string[];
  button: { label: string; href: string } | null;
  /** Small print under the hairline; may hold one link. */
  footnote: { text: string; link: { label: string; href: string } | null };
}

function paragraph(text: string): string {
  return `<tr><td style="padding: 0 0 16px 0">${escapeHtml(text)}</td></tr>`;
}

function button(label: string, href: string): string {
  return `<tr><td style="padding: 8px 0 24px 0"><a href="${escapeHtml(href)}" style="display: inline-block; padding: 12px 20px; border-radius: 10px; background: ${MINT}; color: ${ON_MINT}; font-weight: 600; text-decoration: none">${escapeHtml(label)}</a></td></tr>`;
}

function footnote(note: Layout['footnote']): string {
  const link =
    note.link === null
      ? ''
      : ` <a href="${escapeHtml(note.link.href)}" style="text-decoration: underline">${escapeHtml(note.link.label)}</a>.`;
  return `<tr><td style="padding: 16px 0 0 0; border-top: 1px solid ${HAIRLINE}; font-size: 13px">${escapeHtml(note.text)}${link}</td></tr>`;
}

/** One email's HTML on the sign-in templates' frame (supabase/templates). */
function html(layout: Layout): string {
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8" />',
    '<meta name="viewport" content="width=device-width, initial-scale=1" />',
    '<meta name="color-scheme" content="light dark" />',
    '<meta name="supported-color-schemes" content="light dark" />',
    `<title>${escapeHtml(layout.title)}</title>`,
    '</head>',
    '<body style="margin: 0; padding: 0">',
    `<div style="display: none; max-height: 0; overflow: hidden">${escapeHtml(layout.preview)}</div>`,
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse: collapse">',
    '<tr><td align="center" style="padding: 32px 16px">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width: 480px; border-collapse: collapse; font-family: -apple-system, BlinkMacSystemFont, \'Segoe UI\', Roboto, Helvetica, Arial, sans-serif; font-size: 16px; line-height: 1.5">',
    '<tr><td style="padding: 0 0 28px 0; font-size: 22px; font-weight: 700; letter-spacing: -0.02em">Nett</td></tr>',
    `<tr><td style="padding: 0 0 12px 0; font-size: 19px; font-weight: 600">${escapeHtml(layout.heading)}</td></tr>`,
    ...layout.paragraphs.map((p) => paragraph(p)),
    layout.button === null ? '' : button(layout.button.label, layout.button.href),
    footnote(layout.footnote),
    '</table>',
    '</td></tr>',
    '</table>',
    '</body>',
    '</html>',
  ].join('\n');
}

/** The footer's confirmation: one per pending signup (its id is the idempotency key). */
export function confirmationEmail(input: {
  to: string;
  token: string;
  pendingId: string;
  links: NewsLinks;
}): OutgoingEmail {
  const link = confirmLink(input.links, input.token);
  const intro =
    'You asked for Nett news on nettsavings.com. Confirm your address and Nett will send you news and tips. You can stop them at any time.';
  const expiry = `The link works for ${LINK_DAYS} days.`;
  const ignore = 'Did not ask for this? Ignore this email and you will not hear from Nett.';
  return {
    from: NEWS_FROM,
    to: input.to,
    replyTo: NEWS_REPLY_TO,
    subject: 'Confirm your Nett news',
    html: html({
      title: 'Confirm your Nett news',
      preview: 'One tap to confirm your address.',
      heading: 'Confirm your address',
      paragraphs: [intro, expiry],
      button: { label: 'Confirm and subscribe', href: link },
      footnote: { text: ignore, link: null },
    }),
    text: [
      'Confirm your address',
      '',
      intro,
      '',
      `Confirm and subscribe: ${link}`,
      '',
      expiry,
      '',
      ignore,
    ].join('\n'),
    headers: {},
    idempotencyKey: `news-confirmation-${input.pendingId}`,
    tags: [{ name: 'kind', value: 'confirmation' }],
  };
}

/**
 * The welcome's words for who subscribed: an account (tips for the banks it picked) or an address
 * from the website's footer (no bank picks, so news only). Copy pending approval.
 */
const WELCOME_WORDS = {
  account: {
    intro:
      'You are subscribed to Nett news. Nett will send you tips for the banks you picked, and a note when something new arrives.',
    why: 'You get this because you asked for tips and Nett news in your Nett account.',
  },
  footer: {
    intro: 'You are subscribed to Nett news. Nett will send you a note when something new arrives.',
    why: 'You get this because you asked for Nett news on nettsavings.com.',
  },
} as const;

/** The welcome, once per subscriber (its id is the idempotency key), after the first subscribe. */
export function welcomeEmail(input: {
  to: string;
  subscriberId: string;
  unsubscribeToken: string;
  links: NewsLinks;
  /** An account, or an address that subscribed in the footer. */
  kind: 'account' | 'footer';
}): OutgoingEmail {
  const page = unsubscribePage(input.links, input.unsubscribeToken);
  const app = trimSlash(input.links.app);
  const { intro, why } = WELCOME_WORDS[input.kind];
  const privacy = 'These emails never include your balances or your spending.';
  return {
    from: NEWS_FROM,
    to: input.to,
    replyTo: NEWS_REPLY_TO,
    subject: 'Welcome to Nett news',
    html: html({
      title: 'Welcome to Nett news',
      preview: 'What is new in Nett, and how to stop it.',
      heading: 'You are on the list',
      paragraphs: [intro, privacy],
      button: { label: 'Open Nett', href: app },
      footnote: { text: why, link: { label: 'Unsubscribe', href: page } },
    }),
    text: [
      'You are on the list',
      '',
      intro,
      '',
      privacy,
      '',
      `Open Nett: ${app}`,
      '',
      why,
      `Unsubscribe: ${page}`,
    ].join('\n'),
    headers: {
      'List-Unsubscribe': `<${oneClickLink(input.links, input.unsubscribeToken)}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
    idempotencyKey: `news-welcome-${input.subscriberId}`,
    tags: [{ name: 'kind', value: 'welcome' }],
  };
}
