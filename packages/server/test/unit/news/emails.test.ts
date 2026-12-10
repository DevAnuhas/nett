/**
 * The `news` function's two emails (docs/email.md, D-176): the footer's confirmation and the
 * welcome after an onboarding opt-in. What each links to, the sender, the one-click unsubscribe on
 * the welcome (never on a confirmation, which subscribes nobody), and that nothing is interpolated
 * unescaped. Synthetic addresses only.
 */
import { describe, expect, it } from 'vitest';
import { NEWS_FROM, NEWS_REPLY_TO, confirmationEmail, welcomeEmail } from '../../../src/news/emails.ts';
import type { NewsLinks } from '../../../src/news/emails.ts';

const LINKS: NewsLinks = {
  site: 'https://nettsavings.com',
  app: 'https://app.nettsavings.com',
  functionUrl: 'https://sample.supabase.test/functions/v1/news',
};
const TOKEN = 'abcDEF0123456789-_abcDEF0123456789-_abcDEF0';
const PENDING = '00000000-0000-4000-8000-000000000001';
const SUBSCRIBER = '00000000-0000-4000-8000-000000000002';
const UNSUBSCRIBE = `${SUBSCRIBER}.c2lnbmF0dXJlLW9mLXRoZS1zdWJzY3JpYmVyLWlkLTAwMDA`;

function hrefs(html: string): string[] {
  return [...html.matchAll(/href="(?<url>[^"]*)"/gu)].map((m) => m.groups?.url ?? '');
}

describe('the confirmation email', () => {
  const email = confirmationEmail({ to: 'reader@nett.test', token: TOKEN, pendingId: PENDING, links: LINKS });

  it('comes from the news sender, once per signup, and links only to the website’s confirm page', () => {
    expect({
      from: email.from,
      replyTo: email.replyTo,
      to: email.to,
      subject: email.subject,
      key: email.idempotencyKey,
      tags: email.tags,
      headers: email.headers,
      links: hrefs(email.html),
    }).toStrictEqual({
      from: NEWS_FROM,
      replyTo: NEWS_REPLY_TO,
      to: 'reader@nett.test',
      subject: 'Confirm your Nett news',
      key: `news-confirmation-${PENDING}`,
      tags: [{ name: 'kind', value: 'confirmation' }],
      headers: {},
      links: [`https://nettsavings.com/news/confirm?t=${TOKEN}`],
    });
    expect([NEWS_FROM, NEWS_REPLY_TO]).toStrictEqual([
      'Nett <news@news.nettsavings.com>',
      'hello@nettsavings.com',
    ]);
  });

  it('says how long the link works, and what to do if the person did not ask', () => {
    expect(email.text).toContain(`https://nettsavings.com/news/confirm?t=${TOKEN}`);
    expect(email.text).toContain('7 days');
    expect(email.html).toContain('7 days');
    expect(email.text).toMatch(/did not ask/iu);
  });
});

describe('the welcome email', () => {
  const email = welcomeEmail({
    kind: 'account',
    to: 'reader@nett.test',
    subscriberId: SUBSCRIBER,
    unsubscribeToken: UNSUBSCRIBE,
    links: LINKS,
  });

  it('carries the one-click unsubscribe headers and a visible unsubscribe link', () => {
    expect({
      subject: email.subject,
      key: email.idempotencyKey,
      tags: email.tags,
      headers: email.headers,
      links: hrefs(email.html),
    }).toStrictEqual({
      subject: 'Welcome to Nett news',
      key: `news-welcome-${SUBSCRIBER}`,
      tags: [{ name: 'kind', value: 'welcome' }],
      headers: {
        'List-Unsubscribe': `<https://sample.supabase.test/functions/v1/news/unsubscribe?u=${UNSUBSCRIBE}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
      links: ['https://app.nettsavings.com', `https://nettsavings.com/news/unsubscribe?u=${UNSUBSCRIBE}`],
    });
    expect(email.text).toContain(`https://nettsavings.com/news/unsubscribe?u=${UNSUBSCRIBE}`);
  });

  it('never carries a figure: no amount reaches an email', () => {
    expect(`${email.subject}\n${email.text}`).not.toMatch(/Rs\.?\s?\d|\d[\d,]*\.\d{2}/u);
  });
});

describe('the footer subscriber’s welcome', () => {
  const footer = welcomeEmail({
    kind: 'footer',
    to: 'reader@nett.test',
    subscriberId: SUBSCRIBER,
    unsubscribeToken: UNSUBSCRIBE,
    links: LINKS,
  });

  it('says where they subscribed and promises no tips for banks they never picked', () => {
    expect(footer.text).toContain('on nettsavings.com');
    expect(footer.text).not.toMatch(/banks you picked/u);
  });

  it('carries the same one-click unsubscribe and is sent once per subscriber', () => {
    expect([footer.headers['List-Unsubscribe-Post'], footer.idempotencyKey]).toStrictEqual([
      'List-Unsubscribe=One-Click',
      `news-welcome-${SUBSCRIBER}`,
    ]);
  });
});

describe('both emails', () => {
  const both = [
    confirmationEmail({ to: 'reader@nett.test', token: TOKEN, pendingId: PENDING, links: LINKS }),
    welcomeEmail({
      kind: 'account',
      to: 'reader@nett.test',
      subscriberId: SUBSCRIBER,
      unsubscribeToken: UNSUBSCRIBE,
      links: LINKS,
    }),
  ];

  it('are readable in light and dark: no page or text colour, only the mint button’s own pair', () => {
    const colours = both.flatMap((e) => [
      ...e.html.matchAll(/(?<prop>background|color)(?:-color)?:\s*(?<value>#[0-9a-f]{3,6})/giu),
    ]);
    expect([...new Set(colours.map((m) => `${m.groups?.prop}:${m.groups?.value}`))].toSorted()).toStrictEqual(
      ['background:#86e3a8', 'color:#0e1a14'],
    );
    expect(both.every((e) => e.html.includes('<meta name="color-scheme" content="light dark"'))).toBe(true);
  });

  it('write the product name with a capital N only, in what a person reads', () => {
    for (const e of both) {
      const words = `${e.subject} ${e.text}`.replaceAll(/https?:\/\/\S+/gu, '');
      expect(words).toContain('Nett');
      expect(words).not.toMatch(/\bnett\b|\bNETT\b/u);
    }
  });

  it('escape what they interpolate', () => {
    const odd = confirmationEmail({
      to: 'reader@nett.test',
      token: TOKEN,
      pendingId: PENDING,
      links: { ...LINKS, site: 'https://nettsavings.com/a"b<c>&d' },
    });
    expect(odd.html).toContain('https://nettsavings.com/a&quot;b&lt;c&gt;&amp;d/news/confirm');
    expect(odd.html).not.toContain('a"b<c>');
  });
});
