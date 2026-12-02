import type { ReactNode } from 'react';
import { isActivePath } from '@/lib/nav';
import type { NavItem } from '@/lib/nav';
import { NavLink } from './nav-link';

interface NavItemsProps {
  items: readonly NavItem[];
  variant: 'tab' | 'side';
  /** null while the URL is not known yet (prerendered shell): no item is marked active. */
  pathname: string | null;
  questionsBadge: ReactNode;
}

export function NavItems({ items, variant, pathname, questionsBadge }: NavItemsProps) {
  return items.map((item) => (
    <NavLink
      key={item.href}
      item={item}
      variant={variant}
      active={pathname !== null && isActivePath(pathname, item.href)}
    >
      {item.icon === 'questions' ? questionsBadge : null}
    </NavLink>
  ));
}
