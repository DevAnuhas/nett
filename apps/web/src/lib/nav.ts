/** Navigation. One list feeds the desktop sidebar; phones get a tab bar plus a More sheet. */

export type NavIcon =
  | 'home'
  | 'timeline'
  | 'questions'
  | 'import'
  | 'spending'
  | 'people'
  | 'plan'
  | 'rules'
  | 'settings';

export interface NavItem {
  href:
    | '/'
    | '/timeline'
    | '/questions'
    | '/import'
    | '/spending'
    | '/people'
    | '/plan'
    | '/rules'
    | '/settings';
  label: string;
  icon: NavIcon;
}

const HOME: NavItem = { href: '/', label: 'Home', icon: 'home' };
const TIMELINE: NavItem = { href: '/timeline', label: 'Timeline', icon: 'timeline' };
const QUESTIONS: NavItem = { href: '/questions', label: 'Questions', icon: 'questions' };
const IMPORT: NavItem = { href: '/import', label: 'Import', icon: 'import' };
const SPENDING: NavItem = { href: '/spending', label: 'Spending', icon: 'spending' };
const PEOPLE: NavItem = { href: '/people', label: 'People', icon: 'people' };
const PLAN: NavItem = { href: '/plan', label: 'Plan', icon: 'plan' };
const RULES: NavItem = { href: '/rules', label: 'Rules', icon: 'rules' };
const SETTINGS: NavItem = { href: '/settings', label: 'Settings', icon: 'settings' };

/** Desktop sidebar: everything, in order of how often it is used. */
export const NAV_ITEMS: readonly NavItem[] = [
  HOME,
  TIMELINE,
  QUESTIONS,
  SPENDING,
  PEOPLE,
  PLAN,
  IMPORT,
  RULES,
  SETTINGS,
];
/** Phone tab bar, either side of the add button. */
export const TAB_START: readonly NavItem[] = [HOME, TIMELINE];
export const TAB_END: readonly NavItem[] = [QUESTIONS];
/** Phone "More" sheet. */
export const MORE_ITEMS: readonly NavItem[] = [IMPORT, SPENDING, PEOPLE, PLAN, RULES, SETTINGS];

/** '/' matches only itself; other items match their subtree ('/import/abc' -> Import). */
export function isActivePath(pathname: string, href: NavItem['href']): boolean {
  if (href === '/') return pathname === '/';
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** The More tab is active when the current page is one of its items. */
export function isMoreActive(pathname: string): boolean {
  return MORE_ITEMS.some((item) => isActivePath(pathname, item.href));
}
