'use client';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { NavItems } from './nav-items';

interface ActiveNavItemsProps {
  variant: 'tab' | 'side';
  questionsBadge: ReactNode;
}

/** The only part of the nav that reads the URL, so the rest of the shell stays prerendered. */
export function ActiveNavItems({ variant, questionsBadge }: ActiveNavItemsProps) {
  return <NavItems variant={variant} pathname={usePathname()} questionsBadge={questionsBadge} />;
}
