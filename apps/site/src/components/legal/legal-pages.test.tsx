// @vitest-environment happy-dom
import { AI_DISCLOSURE } from '@nett/core/ai-disclosure.ts';
import { LEGAL_LINKS } from '@nett/core/legal-links.ts';
import { cleanup, render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import PrivacyPage from '@/app/privacy/page';
import SupportPage from '@/app/support/page';
import TermsPage from '@/app/terms/page';
import { SUPPORT_EMAIL } from '@/lib/site';
import { DRAFT_KICKER } from './legal-page';

const PAGES: [string, () => ReactElement][] = [
  ['Terms', TermsPage],
  ['Privacy', PrivacyPage],
  ['Help and support', SupportPage],
];

/** Every text the page shows as a gap for the owner or counsel ([…]). */
function placeholders(): string[] {
  return [...document.querySelectorAll('mark')].map((mark) => mark.textContent);
}

/** The page's text, as a reader gets it. */
function pageText(): string {
  return document.body.textContent;
}

/** The text of the section with this id. */
function section(id: string): string {
  return document.querySelector(`#${id}`)?.textContent ?? '';
}

/** The first words a reader meets, in order: what comes before the title, then the title. */
function opening(): string[] {
  return [...document.querySelectorAll('main p, main h1')].slice(0, 2).map((element) => element.textContent);
}

/** A placeholder is all capitals inside one pair of brackets, so nobody takes it for a fact. */
const PLACEHOLDER = /^\[[A-Z0-9 ,.:’'-]+\]$/u;

/** What a price looks like in running text: a currency beside a number. */
const PRICE = /(?:Rs\.?|LKR|USD|US\$|\$|€|£)\s?\d|\d\s?(?:rupees|dollars)/iu;

/** A phone number: seven or more digits, with the separators people write between them. */
const PHONE = /(?:\+|\b0)\d[\d\s-]{6,}\d/u;

describe('legal pages (drafts)', () => {
  afterEach(() => {
    cleanup();
  });

  it.each(PAGES)('%s says it is a draft pending lawyer review, before its title', (title, Page) => {
    render(<Page />);
    expect(opening()).toStrictEqual([DRAFT_KICKER, title]);
  });

  it.each(PAGES)(
    '%s opens with a notice that it is not in effect and does not bind anyone',
    (_title, Page) => {
      render(<Page />);
      const notice = screen.getByRole('complementary', { name: 'Draft status' });
      expect({
        heading: notice.textContent.includes('Draft for review: not yet in effect'),
        lawyer: notice.textContent.includes('A lawyer has not reviewed this page'),
        binding: notice.textContent.includes('It does not bind you or Nett'),
        beforeTheText: notice.compareDocumentPosition(screen.getAllByRole('heading', { level: 2 })[0]!),
      }).toStrictEqual({
        heading: true,
        lawyer: true,
        binding: true,
        beforeTheText: Node.DOCUMENT_POSITION_FOLLOWING,
      });
    },
  );

  it.each(PAGES)('%s has one h1', (_title, Page) => {
    render(<Page />);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it.each(PAGES)(
    '%s leaves every gap as a visible placeholder in capitals, never an invented detail',
    (_title, Page) => {
      render(<Page />);
      const gaps = placeholders();
      expect([gaps.length > 0, gaps.filter((gap) => !PLACEHOLDER.test(gap))]).toStrictEqual([true, []]);
    },
  );

  it.each(PAGES)('%s states no price', (_title, Page) => {
    render(<Page />);
    expect(PRICE.exec(pageText())).toBeNull();
  });

  it.each(PAGES)('%s ends with the help and legal links every Nett app shows', (_title, Page) => {
    render(<Page />);
    const nav = screen.getByRole('navigation', { name: 'Help and legal' });
    expect(
      within(nav)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toStrictEqual(LEGAL_LINKS.map((link) => link.href));
  });
});

describe('privacy (draft)', () => {
  afterEach(() => {
    cleanup();
  });

  it('names who is responsible only as placeholders', () => {
    render(<PrivacyPage />);
    expect(
      ['[LEGAL ENTITY NAME]', '[REGISTERED ADDRESS]', '[CONTACT EMAIL]'].filter(
        (gap) => !placeholders().includes(gap),
      ),
    ).toStrictEqual([]);
    expect(section('who')).not.toContain('@');
  });

  it('lists every company that handles data for Nett, each with what it does', () => {
    render(<PrivacyPage />);
    const companies = [...document.querySelectorAll('#who-else > ul:first-of-type > li > strong')].map(
      (name) => name.textContent,
    );
    expect(companies).toStrictEqual([
      'Supabase',
      'Vercel',
      'OpenAI',
      'Resend',
      'RevenueCat',
      'Apple',
      'Google',
      'Cloudflare',
      'Push services',
    ]);
  });

  it('says where the two it can vouch for keep data, and leaves the rest to be confirmed', () => {
    render(<PrivacyPage />);
    expect({
      supabase: section('who-else').includes('Mumbai, India region (ap-south-1)'),
      openai: section('who-else').includes('OpenAI, in the United States'),
      transfers: section('transfers').includes(
        'in India (Supabase, Vercel) and in the United States (OpenAI)',
      ),
      toConfirm: placeholders().includes(
        '[WHERE RESEND, REVENUECAT, APPLE, GOOGLE AND CLOUDFLARE PROCESS IT: TO CONFIRM]',
      ),
      act: section('transfers').includes('Section 26 of the Act, as replaced by Act No. 22 of 2025'),
    }).toStrictEqual({ supabase: true, openai: true, transfers: true, toConfirm: true, act: true });
  });

  it('gives RevenueCat only the account’s id, and says what the purchase itself carries', () => {
    render(<PrivacyPage />);
    const text = section('who-else');
    expect([
      text.includes('against your account’s id, a random code'),
      text.includes('no name, email, bank or balance'),
      text.includes('the store transaction, your storefront country and your device’s IP address'),
    ]).toStrictEqual([true, true, true]);
  });

  it('says about AI only what the approved disclosure says, word for word', () => {
    render(<PrivacyPage />);
    const text = section('who-else');
    const approved = [
      AI_DISCLOSURE.title,
      AI_DISCLOSURE.intro,
      AI_DISCLOSURE.sentHeading,
      ...AI_DISCLOSURE.sent,
      AI_DISCLOSURE.neverSentHeading,
      ...AI_DISCLOSURE.neverSent,
      AI_DISCLOSURE.control,
    ];
    expect(approved.filter((line) => !text.includes(line))).toStrictEqual([]);
  });

  it('leaves a placeholder where any new wording about AI would go', () => {
    render(<PrivacyPage />);
    expect(
      [
        '[ANY FURTHER WORDING ABOUT AI, ONCE APPROVED]',
        '[HOW THIS SECTION DESCRIBES FILING WITH AI: WORDING TO BE APPROVED]',
      ].filter((gap) => !placeholders().includes(gap)),
    ).toStrictEqual([]);
  });

  it('covers news email: who gets it, what Resend holds and never holds, how to stop, and the record kept', () => {
    render(<PrivacyPage />);
    const news = section('news');
    expect({
      footer: news.includes('subscribes it only when you press the button in that email'),
      onboarding: news.includes('a box to get tips for your banks and Nett news is ticked'),
      holds: news.includes('your email address, the codes of the banks you picked'),
      progress: news.includes('how far through setup you are'),
      never: news.includes(
        'never an amount, your salary, your payday, a balance or anything from your ledger',
      ),
      unsubscribe: news.includes('every news email has an unsubscribe link'),
      settings: news.includes('Settings in the apps has a switch'),
      record: news.includes('when you agreed, where'),
      wording: news.includes('which wording you were shown'),
      tickedBoxOpen: placeholders().includes(
        '[OWNER AND COUNSEL TO CONFIRM WHETHER A BOX TICKED BY DEFAULT IS CONSENT UNDER THE ACT]',
      ),
    }).toStrictEqual({
      footer: true,
      onboarding: true,
      holds: true,
      progress: true,
      never: true,
      unsubscribe: true,
      settings: true,
      record: true,
      wording: true,
      tickedBoxOpen: true,
    });
  });

  it('says what this website itself does: no sign-in, no cookies, no trackers', () => {
    render(<PrivacyPage />);
    expect(section('website')).toContain('It sets no cookies and runs no analytics or advertising trackers');
  });

  it('keeps the anchors other pages link to', () => {
    render(<PrivacyPage />);
    expect(['deletion', 'news'].filter((id) => document.querySelector(`#${id}`) === null)).toStrictEqual([]);
  });

  it('says deleting the account does not cancel an App Store subscription', () => {
    render(<PrivacyPage />);
    expect(section('deletion')).toContain(
      'Deleting your Nett account does not cancel a subscription you bought in the App Store',
    );
  });

  it('points complaints at the Data Protection Authority', () => {
    render(<PrivacyPage />);
    expect(screen.getByRole('link', { name: 'dpa.gov.lk' }).getAttribute('href')).toBe(
      'https://www.dpa.gov.lk',
    );
  });
});

describe('terms (draft)', () => {
  afterEach(() => {
    cleanup();
  });

  it('names the entity, its address and the governing law only as placeholders', () => {
    render(<TermsPage />);
    expect(
      ['[LEGAL ENTITY NAME]', '[REGISTERED ADDRESS]', '[GOVERNING LAW]', '[CONTACT EMAIL]'].filter(
        (gap) => !placeholders().includes(gap),
      ),
    ).toStrictEqual([]);
  });

  it('describes the subscription without a price', () => {
    render(<TermsPage />);
    const text = section('subscription');
    expect({
      monthly: text.includes('a monthly subscription with a 14-day free trial'),
      appStore: text.includes('through the App Store'),
      price: text.includes('The App Store shows the price before you subscribe'),
      manage: text.includes('You manage and cancel it in your Apple account'),
      settingsOnly: text.includes('Without an active subscription, only Settings opens'),
      nothingLost: text.includes('keep being stored'),
    }).toStrictEqual({
      monthly: true,
      appStore: true,
      price: true,
      manage: true,
      settingsOnly: true,
      nothingLost: true,
    });
  });

  it('says no bank logins and not financial advice', () => {
    render(<TermsPage />);
    expect(
      ['No bank logins', 'Not financial advice'].map((name) => screen.getByRole('heading', { name }).tagName),
    ).toStrictEqual(['H2', 'H2']);
  });

  it('leaves liability for counsel to write', () => {
    render(<TermsPage />);
    expect(
      section('liability')
        .replaceAll(/\[[^\]]+\]/gu, '')
        .trim(),
    ).toBe('Liability');
  });
});

describe('help and support (draft)', () => {
  afterEach(() => {
    cleanup();
  });

  it('gives the support address as a link that opens an email', () => {
    render(<SupportPage />);
    expect(
      screen.getAllByRole('link', { name: SUPPORT_EMAIL }).map((link) => link.getAttribute('href')),
    ).toStrictEqual([`mailto:${SUPPORT_EMAIL}`, `mailto:${SUPPORT_EMAIL}`, `mailto:${SUPPORT_EMAIL}`]);
    expect(SUPPORT_EMAIL).toBe('support@nettsavings.com');
  });

  it('links to the guides', () => {
    render(<SupportPage />);
    const guides = [...document.querySelectorAll('#guides a')].map((link) => link.getAttribute('href'));
    expect(guides).toStrictEqual(['/download', '/mcp', '/mcp/tools']);
  });

  it('answers the questions people have: texts not showing, a held statement, no Safe to spend number', () => {
    render(<SupportPage />);
    expect({
      banks: section('bank-texts').includes('Commercial Bank of Ceylon, Sampath Bank'),
      keptAside: section('bank-texts').includes('Bank messages kept aside'),
      held: section('statement-held').includes(
        'If anything is off, nothing changes and you see exactly why.',
      ),
      noNumber: section('no-number').includes('Nett shows no number until it has seen a payday'),
      copy: section('where').includes('Nett answers within one month'),
    }).toStrictEqual({ banks: true, keptAside: true, held: true, noNumber: true, copy: true });
  });

  it('gives no phone number', () => {
    render(<SupportPage />);
    expect(PHONE.exec(pageText())).toBeNull();
    expect(document.querySelectorAll('a[href^="tel:"]')).toHaveLength(0);
  });

  it('tells people never to send a bank password or a one-time password', () => {
    render(<SupportPage />);
    expect(section('contact')).toContain('Never send your bank password, a one-time password');
  });
});
