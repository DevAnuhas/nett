import Link from 'next/link';
import type { ReactNode } from 'react';
import type { NavItem } from '@/lib/nav';
import { cn } from '@/lib/utils';
import { NavIcon } from './nav-icon';
import { NavPending } from './nav-pending';

interface NavLinkProps {
  item: NavItem;
  variant: 'tab' | 'side';
  active: boolean;
  /** Count badge (streams in). */
  children?: ReactNode;
}

export function NavLink({ item, variant, active, children }: NavLinkProps) {
  if (variant === 'tab') {
    return (
      <Link
        href={item.href}
        aria-current={active ? 'page' : undefined}
        className={cn(
          'relative flex min-h-14 flex-1 flex-col items-center justify-center gap-1 rounded-md text-xs transition-colors duration-[var(--nett-dur-fast)] active:bg-muted',
          active ? 'font-semibold text-foreground' : 'font-medium text-subtle hover:text-foreground',
        )}
      >
        <NavPending variant="tab" />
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
        'relative flex min-h-10 items-center gap-3 rounded-md px-3 text-base transition-colors duration-[var(--nett-dur-fast)] active:bg-muted',
        active
          ? 'bg-card font-medium text-foreground shadow-sm'
          : 'text-muted-foreground hover:bg-muted hover:text-foreground',
      )}
    >
      <NavPending variant="side" />
      <NavIcon name={item.icon} className="size-5" />
      <span className="flex-1">{item.label}</span>
      {children}
    </Link>
  );
}
