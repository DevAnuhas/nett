import Link from 'next/link';
import { Wordmark } from '@/components/nett/wordmark';
import { AccountMenu } from './account-menu';

/** Phone header: the wordmark and the account menu. Scrolls away; the tab bar stays. */
export function MobileHeader() {
  return (
    <header className="flex h-14 items-center justify-between px-[var(--nett-gutter)] pt-[env(safe-area-inset-top)] lg:hidden">
      <Link href="/" aria-label="Nett, home" className="-ml-1 flex min-h-11 items-center rounded-md px-1">
        <Wordmark size="sm" />
      </Link>
      <AccountMenu variant="header" />
    </header>
  );
}
