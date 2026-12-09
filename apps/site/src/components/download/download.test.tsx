// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { appStoreState } from '@/lib/app-store';
import { APP_STORE_BADGE } from '@/lib/app-store-badge';
import { APP_URL, IOS_MINIMUM } from '@/lib/site';
import { DownloadContent } from './download-content';

const LISTING = 'https://apps.apple.com/lk/app/nett-savings/id1234567890';

/** A price, a plan or a trial: none of them is on the website. */
const PRICE =
  /(?:Rs\.?|LKR|USD|US\$|\$|€|£)\s?\d|\d\s?(?:rupees|dollars)|free trial|subscription|per month/iu;

/** The links and buttons drawn as the page's mint button. */
function primaryButtons(): string[] {
  return [...document.querySelectorAll('a, button')]
    .filter((element) => element.className.includes('primary'))
    .map((element) => element.textContent);
}

describe('the download page, before the app is on the App Store', () => {
  afterEach(() => {
    cleanup();
  });

  it('says honestly that the app is in testing and coming, in Sri Lanka, under its store name', () => {
    render(<DownloadContent store={appStoreState(null)} />);
    expect({
      heading: screen.getByRole('heading', { name: 'Coming to the App Store in Sri Lanka' }).tagName,
      says: screen.getByText(/Nett for iPhone is in testing/u).textContent,
    }).toStrictEqual({
      heading: 'H2',
      says: `Nett for iPhone is in testing. When it is on the App Store it will be listed as Nett Savings, and this page will link straight to it. iPhone, iOS ${IOS_MINIMUM} or later.`,
    });
  });

  it('shows no App Store badge and no link to the App Store: a badge that leads nowhere would be a lie', () => {
    render(<DownloadContent store={appStoreState(null)} />);
    expect({
      badges: document.querySelectorAll('img').length,
      storeLinks: document.querySelectorAll('a[href*="apple.com"]').length,
      onTheStore: screen.queryByRole('heading', { name: 'Nett is on the App Store' }),
    }).toStrictEqual({ badges: 0, storeLinks: 0, onTheStore: null });
  });

  it('makes the browser the one mint button, at the web app’s own address', () => {
    render(<DownloadContent store={appStoreState(null)} />);
    expect([
      primaryButtons(),
      screen.getByRole('link', { name: 'Use Nett in your browser' }).getAttribute('href'),
    ]).toStrictEqual([['Use Nett in your browser'], APP_URL]);
  });

  it('offers news by email for the day it is out', () => {
    render(<DownloadContent store={appStoreState(null)} />);
    expect(screen.getByRole('link', { name: 'Get Nett news by email' }).getAttribute('href')).toBe('#news');
  });
});

describe('the download page, once the App Store address is set', () => {
  afterEach(() => {
    cleanup();
  });

  it('becomes the real link: Apple’s badge, unchanged, leading to the listing', () => {
    render(<DownloadContent store={appStoreState(LISTING)} />);
    const badge = screen.getByRole('img', { name: 'Download on the App Store' });
    expect({
      heading: screen.getByRole('heading', { name: 'Nett is on the App Store' }).tagName,
      src: badge.getAttribute('src'),
      height: Number(badge.getAttribute('height')),
      link: badge.closest('a')?.getAttribute('href'),
      testing: screen.queryByText(/in testing/u),
    }).toStrictEqual({ heading: 'H2', src: APP_STORE_BADGE.src, height: 54, link: LISTING, testing: null });
  });

  it('has no mint button: the badge is the action, and the browser is the other choice', () => {
    render(<DownloadContent store={appStoreState(LISTING)} />);
    expect([
      primaryButtons(),
      screen.getByRole('link', { name: 'Use Nett in your browser' }).className.includes('secondary'),
    ]).toStrictEqual([[], true]);
  });
});

describe.each([
  ['before the listing', null],
  ['after the listing', LISTING],
])('the download page %s', (_state, url) => {
  afterEach(() => {
    cleanup();
  });

  it('states no price, plan or trial anywhere', () => {
    render(<DownloadContent store={appStoreState(url)} />);
    expect(PRICE.exec(document.body.textContent)).toBeNull();
  });

  it('says which iPhones it runs on, from the app’s own setting', () => {
    render(<DownloadContent store={appStoreState(url)} />);
    expect(document.body.textContent).toContain(`iPhone, iOS ${IOS_MINIMUM} or later.`);
  });

  it('is honest about Android: no app, and what a browser can and cannot do there', () => {
    render(<DownloadContent store={appStoreState(url)} />);
    expect(screen.getByRole('heading', { name: 'On Android' }).nextElementSibling?.textContent).toBe(
      'There is no Android app. Nett works in your browser on Android for statements and for adding payments by hand. Reading bank texts needs an iPhone.',
    );
  });

  it('says what the iPhone app adds, one line each', () => {
    render(<DownloadContent store={appStoreState(url)} />);
    const names = [...document.querySelectorAll('#iphone-title + ul > li > span')].map(
      (name) => name.textContent,
    );
    expect(names).toStrictEqual([
      'Bank texts, caught as they arrive.',
      'Widgets.',
      'A Face ID lock.',
      'Statements from the share sheet.',
    ]);
  });

  it('never asks anyone to sign in on this website', () => {
    render(<DownloadContent store={appStoreState(url)} />);
    expect(document.querySelectorAll('form, input')).toHaveLength(0);
  });
});
