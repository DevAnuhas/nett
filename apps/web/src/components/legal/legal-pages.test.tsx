// @vitest-environment happy-dom
import { cleanup, render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import PrivacyPage from '@/app/(legal)/privacy/page';
import SupportPage from '@/app/(legal)/support/page';
import TermsPage from '@/app/(legal)/terms/page';
import AccountDeletedFilesLeftPage from '@/app/account-deleted/files-left/page';
import AccountDeletedPage from '@/app/account-deleted/page';
import { isPublicPath } from '@/lib/auth/paths';
import { LEGAL_LINKS } from './legal-links';

const PAGES: [string, () => ReactElement][] = [
  ['Terms', TermsPage],
  ['Privacy', PrivacyPage],
  ['Help and support', SupportPage],
];

/** Every text the page shows as a gap for the owner ([…]). */
function placeholders(): string[] {
  return [...document.querySelectorAll('mark')].map((m) => m.textContent ?? '');
}

/** The page's text, as a reader gets it. */
function pageText(): string {
  return document.body.textContent ?? '';
}

/** The page's text outside the owner's placeholders: what it claims today. */
function claims(): string {
  const copy = document.body.cloneNode(true);
  if (!(copy instanceof HTMLElement)) return '';
  for (const mark of copy.querySelectorAll('mark')) mark.remove();
  return copy.textContent ?? '';
}

/** The text of the section with this id. */
function section(id: string): string {
  return document.querySelector(`#${id}`)?.textContent ?? '';
}

/** The draft marker and the page title, in the order a reader meets them. */
function readingOrder(): string[] {
  return [...document.querySelectorAll('aside[aria-label="Draft status"], h1')].map((el) => el.tagName);
}

const BRACKETED = /^\[.+\]$/u;

describe('legal pages (drafts)', () => {
  afterEach(() => {
    cleanup();
  });

  it.each(PAGES)('%s says it is a draft not in effect, before anything else', (title, Page) => {
    render(<Page />);
    const marker = screen.getByRole('complementary', { name: 'Draft status' });
    expect([
      marker.textContent?.includes('Draft for review: not yet in effect'),
      screen.getByRole('heading', { level: 1 }).textContent,
      readingOrder(),
    ]).toStrictEqual([true, title, ['ASIDE', 'H1']]);
  });

  it.each(PAGES)('%s leaves the owner’s details as visible placeholders, never invented', (_title, Page) => {
    render(<Page />);
    const gaps = placeholders();
    expect([gaps.length > 0, gaps.every((g) => BRACKETED.test(g))]).toStrictEqual([true, true]);
  });

  it('privacy names the owner and contact as placeholders, every processor and region, and the transfer', () => {
    render(<PrivacyPage />);
    const text = pageText();
    expect({
      owner: placeholders().includes('[Owner legal name]'),
      contact: placeholders().includes('[contact email]'),
      processors: ['Supabase', 'Vercel'].every((p) => text.includes(p)),
      regions: ['Mumbai, India', 'ap-south-1'].every((r) => text.includes(r)),
      transfer: text.includes('Section 26 of the Act, as replaced by Act No. 22 of 2025'),
      otps: text.includes('One-time passwords are dropped before anything is stored'),
      deletionAnchor: document.querySelector('#deletion') !== null,
      complaint: within(document.body).getByRole('link', { name: 'dpa.gov.lk' }).getAttribute('href'),
    }).toStrictEqual({
      owner: true,
      contact: true,
      processors: true,
      regions: true,
      transfer: true,
      otps: true,
      deletionAnchor: true,
      complaint: 'https://www.dpa.gov.lk',
    });
  });

  it('privacy claims only what is true of the running service', () => {
    render(<PrivacyPage />);
    const today = claims();
    expect({
      // Sign-in email is still Supabase Auth's built-in mailer. The approved disclosure
      // is visible even when inference has not been enabled.
      resend: pageText().includes('Resend'),
      aiDisclosure: section('who-else').includes('What Nett sends to OpenAI'),
      aiOff: section('who-else').includes('AI features are currently off.'),
      mailer: section('who-else').includes('Supabase Auth’s built-in email service'),
      // IP address and user agent are processed (Auth, Vercel, Supabase logs).
      technical: ['IP address', 'user agent'].every((t) => section('what').includes(t)),
      // What is left after deletion, and roughly how long.
      nothingKept: today.includes('Nothing is kept afterwards'),
      leftAfter: ['an hour', 'a day', 'account’s id'].every((t) => section('deletion').includes(t)),
      // Production's Auth keeps no audit log in Nett's database (its events go to Supabase's Auth
      // logs only), so nothing may claim one is kept until deletion, purged by it, or left behind.
      auditLogKept: today.includes('audit log'),
      noLongTermLog: section('retention').includes('keeps no long-term log of your sign-ins'),
      ifEverKept: section('retention').includes('deleting your account removes your entries'),
      lateUpload: section('deletion').includes('still uploading'),
      // Supabase's Auth logs hold every auth event, and the deletion itself, for up to a day.
      authLogs: ['IP address', 'user agent', 'email address', 'account id'].every((t) =>
        section('retention').includes(t),
      ),
      deletionInAuthLogs: section('deletion').includes('the deletion itself'),
      // Tokens: a hash, plus a short prefix and their dates (never "only a hash").
      onlyAHash: today.includes('only a one-way hash'),
      onlyHashes: today.includes('only as one-way hashes'),
      prefix: section('what').includes('first 12 characters'),
      // Sign out says what it does, and what it leaves (checked on the local stack's Auth).
      everywhere: today.includes('signing out ends it everywhere'),
      signOut: section('security').includes('doesn’t disconnect'),
      connectedApps: section('security').includes('can’t renew'),
      // Nothing alerts anyone when a step after the account fails: no promise of a hand clean-up, and
      // the server log that names the account is Vercel's, kept about an hour.
      byHand: today.includes('by hand'),
      serverLogNamesId: section('deletion').includes('server logs your account’s id'),
      serverLogHour: section('deletion').includes('kept for about an hour'),
      // Push subscriptions and passkey keys are stored whole: only phone and agent tokens are not.
      tokensWhole: section('security').includes('Phone and agent tokens are never stored whole'),
    }).toStrictEqual({
      resend: false,
      aiDisclosure: true,
      aiOff: false,
      mailer: true,
      technical: true,
      nothingKept: false,
      leftAfter: true,
      auditLogKept: false,
      noLongTermLog: true,
      ifEverKept: true,
      lateUpload: true,
      authLogs: true,
      deletionInAuthLogs: true,
      onlyAHash: false,
      onlyHashes: false,
      prefix: true,
      everywhere: false,
      signOut: true,
      connectedApps: true,
      byHand: false,
      serverLogNamesId: true,
      serverLogHour: true,
      tokensWhole: true,
    });
  });

  it('terms say no bank logins and not financial advice', () => {
    render(<TermsPage />);
    expect([
      screen.getByRole('heading', { name: 'No bank logins' }) !== null,
      screen.getByRole('heading', { name: 'Not financial advice' }) !== null,
    ]).toStrictEqual([true, true]);
  });

  it('every legal page ends with links to the others, and all of them open signed out', () => {
    render(<TermsPage />);
    const nav = screen.getByRole('navigation', { name: 'Help and legal' });
    expect({
      links: within(nav)
        .getAllByRole('link')
        .map((a) => a.getAttribute('href')),
      public: LEGAL_LINKS.every((link) => isPublicPath(link.href)),
    }).toStrictEqual({ links: ['/support', '/privacy', '/terms'], public: true });
  });

  it('the deleted page opens signed out, says it is done, and links back to sign-in and help', () => {
    render(<AccountDeletedPage />);
    expect({
      public: isPublicPath('/account-deleted'),
      heading: screen.getByRole('heading', { level: 1 }).textContent,
      signIn: screen.getByRole('link', { name: 'Back to sign in' }).getAttribute('href'),
      whatIsLeft: screen.getByRole('link', { name: 'What is left, and for how long' }).getAttribute('href'),
      help: within(screen.getByRole('navigation', { name: 'Help and legal' }))
        .getAllByRole('link')
        .map((a) => a.getAttribute('href')),
    }).toStrictEqual({
      public: true,
      heading: 'Your account is deleted',
      signIn: '/sign-in',
      whatIsLeft: '/privacy#deletion',
      help: ['/support', '/privacy', '/terms'],
    });
  });

  it('says the files are gone only when the sweep after the account went through', () => {
    render(<AccountDeletedPage />);
    const swept = pageText();
    cleanup();
    render(<AccountDeletedFilesLeftPage />);
    const left = pageText();
    expect({
      sweptFilesGone: swept.includes('statement files, receipt photos'),
      leftPublic: isPublicPath('/account-deleted/files-left'),
      leftFilesGone: left.includes('statement files, receipt photos'),
      leftSaysSo: left.includes('except any file that was still uploading'),
      leftByHand: left.includes('by hand'),
      leftHeading: screen.getByRole('heading', { level: 1 }).textContent,
    }).toStrictEqual({
      sweptFilesGone: true,
      leftPublic: true,
      leftFilesGone: false,
      leftSaysSo: true,
      leftByHand: false,
      leftHeading: 'Your account is deleted',
    });
  });
});
