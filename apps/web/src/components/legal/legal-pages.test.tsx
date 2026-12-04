// @vitest-environment happy-dom
import { cleanup, render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import PrivacyPage from '@/app/(legal)/privacy/page';
import SupportPage from '@/app/(legal)/support/page';
import TermsPage from '@/app/(legal)/terms/page';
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
      processors: ['Supabase', 'Vercel', 'Resend'].every((p) => text.includes(p)),
      regions: ['Mumbai, India', 'ap-south-1', 'United States'].every((r) => text.includes(r)),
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
      help: within(screen.getByRole('navigation', { name: 'Help and legal' }))
        .getAllByRole('link')
        .map((a) => a.getAttribute('href')),
    }).toStrictEqual({
      public: true,
      heading: 'Your account is deleted',
      signIn: '/sign-in',
      help: ['/support', '/privacy', '/terms'],
    });
  });
});
