'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { isActivePath } from '@/lib/nav';
import type { NavItem } from '@/lib/nav';
import { cn } from '@/lib/utils';
import { NavIcon } from './nav-icon';

interface NavLinkProps {
  item: NavItem;
  variant: 'tab' | 'side';
  /** Count badge (streams in). */
  children?: ReactNode;
}

export function NavLink({ item, variant, children }: NavLinkProps) {
  const active = isActivePath(usePathname(), item.href);
  if (variant === 'tab') {
    return (
      <Link
        href={item.href}
        aria-current={active ? 'page' : undefined}
        className={cn(
          'relative flex min-h-14 flex-1 flex-col items-center justify-center gap-1 rounded-md text-xs transition-colors duration-[var(--nett-dur-fast)]',
          active ? 'font-semibold text-foreground' : 'font-medium text-subtle hover:text-foreground',
        )}
      >
        <span className="relative">
          <NavIcon name={item.icon} />
          {children}
        </span>
        {item.label}
      </Link>
    );
  }
  return (
    <Link
      href={item.href}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex min-h-10 items-center gap-3 rounded-md px-3 text-base transition-colors duration-[var(--nett-dur-fast)]',
        active
          ? 'bg-card font-medium text-foreground shadow-sm'
          : 'text-muted-foreground hover:bg-muted hover:text-foreground',
      )}
    >
      <NavIcon name={item.icon} className="size-5" />
      <span className="flex-1">{item.label}</span>
      {children}
    </Link>
  );
}
