import Link from 'next/link';
import { Suspense } from 'react';
import { FastAddButton } from '@/components/fast-add/fast-add-button';
import { Wordmark } from '@/components/nett/wordmark';
import { NAV_ITEMS } from '@/lib/nav';
import { AccountMenu } from './account-menu';
import { ActiveNavItems } from './active-nav-items';
import { NavItems } from './nav-items';
import { QuestionBadge } from './question-badge';

const BADGE = (
  <Suspense fallback={null}>
    <QuestionBadge variant="side" />
  </Suspense>
);
const INACTIVE = <NavItems items={NAV_ITEMS} variant="side" pathname={null} questionsBadge={BADGE} />;

/** Desktop navigation from 1024 px. */
export function Sidebar() {
  return (
    <aside className="fixed inset-y-0 left-0 z-30 hidden w-[var(--nett-sidebar-width)] flex-col border-r px-4 py-6 lg:flex">
      <Link
        href="/"
        aria-label="nett, home"
        className="mb-6 flex min-h-10 items-center self-start rounded-md px-3"
      >
        <Wordmark size="sm" />
      </Link>
      <div className="mb-6">
        <FastAddButton variant="side" />
      </div>
      <nav aria-label="Main" className="flex flex-col gap-1">
        <Suspense fallback={INACTIVE}>
          <ActiveNavItems items={NAV_ITEMS} variant="side" questionsBadge={BADGE} />
        </Suspense>
      </nav>
      <div className="mt-auto">
        <AccountMenu variant="sidebar" />
      </div>
    </aside>
  );
}
