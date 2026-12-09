/** The website's navigation, in one place for the header, the phone menu and the footer (docs/design/website.md, Site frame). */
import { LEGAL_LINKS } from '@nett/core/legal-links.ts';
import { APP_URL } from '@/lib/site';

export interface NavLink {
  href: string;
  label: string;
}

const HOW_IT_WORKS: NavLink = { href: '/#how-it-works', label: 'How it works' };
const BANKS: NavLink = { href: '/#banks', label: 'Banks' };
const AGENTS: NavLink = { href: '/mcp', label: 'For AI agents' };
const BLOG: NavLink = { href: '/blog', label: 'Blog' };
const HELP: NavLink = { href: '/support', label: 'Help' };

/** Signing in happens in the web app, never on this website. */
export const SIGN_IN_LINK: NavLink = { href: `${APP_URL}/sign-in`, label: 'Sign in' };

/** Where "Get Nett" goes, from every page. */
export const DOWNLOAD_LINK: NavLink = { href: '/download', label: 'Get Nett' };

/**
 * The header's links, in order. "Blog" appears with the first published post and not before: until
 * then nothing on the website points at an empty list.
 */
export function mainLinks(hasPosts: boolean): NavLink[] {
  return [HOW_IT_WORKS, BANKS, AGENTS, ...(hasPosts ? [BLOG] : []), HELP];
}

/** The phone menu: the header's links, then "Sign in", which has no room beside "Get Nett" there. */
export function menuLinks(hasPosts: boolean): NavLink[] {
  return [...mainLinks(hasPosts), SIGN_IN_LINK];
}

export interface NavGroup {
  title: string;
  links: readonly NavLink[];
}

/** The footer. Help and the legal pages are the one list every Nett app shows (packages/core). */
export function footerGroups(hasPosts: boolean): NavGroup[] {
  return [
    {
      title: 'Product',
      links: [HOW_IT_WORKS, BANKS, DOWNLOAD_LINK, { href: APP_URL, label: 'Use it in your browser' }],
    },
    {
      title: 'Learn',
      links: [...(hasPosts ? [BLOG] : []), AGENTS, { href: '/mcp/tools', label: 'MCP tool reference' }],
    },
    { title: 'Help and legal', links: LEGAL_LINKS },
  ];
}

/**
 * Whether a link is the page the reader is on. A link to a section of Home is never "the page", and
 * nothing is while the address is not known yet.
 */
export function isCurrent(href: string, pathname: string | null): boolean {
  if (pathname === null || href.includes('#')) return false;
  return href === pathname || (href !== '/' && pathname.startsWith(`${href}/`));
}
