/** Primary navigation. One list feeds the phone tab bar and the desktop sidebar. */

export type NavIcon = 'home' | 'timeline' | 'questions' | 'import';

export interface NavItem {
  href: '/' | '/timeline' | '/questions' | '/import';
  label: string;
  icon: NavIcon;
}

export const NAV_ITEMS: readonly NavItem[] = [
  { href: '/', label: 'Home', icon: 'home' },
  { href: '/timeline', label: 'Timeline', icon: 'timeline' },
  { href: '/questions', label: 'Questions', icon: 'questions' },
  { href: '/import', label: 'Import', icon: 'import' },
];

/** '/' matches only itself; other items match their subtree ('/import/abc' -> Import). */
export function isActivePath(pathname: string, href: NavItem['href']): boolean {
  if (href === '/') return pathname === '/';
  return pathname === href || pathname.startsWith(`${href}/`);
}
