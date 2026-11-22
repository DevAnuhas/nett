'use client';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import type { NavItem } from '@/lib/nav';
import { NavItems } from './nav-items';

interface ActiveNavItemsProps {
  items: readonly NavItem[];
  variant: 'tab' | 'side';
  questionsBadge: ReactNode;
}

/** The only part of the nav that reads the URL, so the rest of the shell stays prerendered. */
export function ActiveNavItems({ items, variant, questionsBadge }: ActiveNavItemsProps) {
  return (
    <NavItems items={items} variant={variant} pathname={usePathname()} questionsBadge={questionsBadge} />
  );
}
