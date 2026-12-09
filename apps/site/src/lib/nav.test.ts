import { LEGAL_LINKS } from '@nett/core/legal-links.ts';
import { describe, expect, it } from 'vitest';
import { DOWNLOAD_LINK, SIGN_IN_LINK, footerGroups, isCurrent, mainLinks } from './nav';

const PAGES = new Set([
  'https://nettsavings.com/',
  'https://nettsavings.com/download',
  'https://nettsavings.com/blog',
  'https://nettsavings.com/mcp',
  'https://nettsavings.com/mcp/tools',
  'https://nettsavings.com/privacy',
  'https://nettsavings.com/terms',
  'https://nettsavings.com/support',
  'https://app.nettsavings.com/',
  'https://app.nettsavings.com/sign-in',
]);

function everyLink(hasPosts: boolean): { href: string; label: string }[] {
  return [
    ...mainLinks(hasPosts),
    SIGN_IN_LINK,
    DOWNLOAD_LINK,
    ...footerGroups(hasPosts).flatMap((group) => group.links),
  ];
}

/** Every link's full address, without its #section. */
function everyPage(): string[] {
  return everyLink(true).map((link) =>
    new URL(link.href, 'https://nettsavings.com').href.replace(/#.*$/u, ''),
  );
}

describe('navigation', () => {
  it('links only to pages the website has, or into the web app', () => {
    expect(everyPage().filter((href) => !PAGES.has(href))).toStrictEqual([]);
  });

  it('names the header’s links as the site frame does', () => {
    expect(mainLinks(true).map((link) => link.label)).toStrictEqual([
      'How it works',
      'Banks',
      'For AI agents',
      'Blog',
      'Help',
    ]);
  });

  it('shows "Blog" only once a post is published: nothing points at an empty list', () => {
    const labels = everyLink(false).map((link) => link.label);
    expect([
      labels.includes('Blog'),
      everyLink(true).filter((link) => link.label === 'Blog').length,
    ]).toStrictEqual([false, 2]);
  });

  it('sends "Sign in" to the web app and "Get Nett" to the download page', () => {
    expect([SIGN_IN_LINK.href, DOWNLOAD_LINK.href]).toStrictEqual([
      'https://app.nettsavings.com/sign-in',
      '/download',
    ]);
  });

  it('never links to a price', () => {
    expect(everyLink(true).filter((link) => /pric|plan|cost|free/iu.test(link.label))).toStrictEqual([]);
  });

  it('ends the footer with the help and legal links every Nett app shows', () => {
    expect(footerGroups(true).at(-1)?.links).toBe(LEGAL_LINKS);
  });

  it.each([
    ['/blog', '/blog', true],
    ['/blog', '/blog/a-post', true],
    ['/mcp', '/mcp/tools', true],
    ['/mcp', '/mcpx', false],
    ['/', '/', true],
    ['/', '/blog', false],
    ['/#how-it-works', '/', false],
    ['/support', '/privacy', false],
    ['/blog', null, false],
  ])('%s on %s: current is %s', (href, pathname, expected) => {
    expect(isCurrent(href, pathname)).toBe(expected);
  });
});
