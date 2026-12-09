import Link from 'next/link';
import { Suspense } from 'react';
import { FastAddButton } from '@/components/fast-add/fast-add-button';
import { Wordmark } from '@/components/nett/wordmark';
import { NAV_ITEMS } from '@/lib/nav';
import { AccountMenu } from './account-menu';
import { ActiveNavItems } from './active-nav-items';
import { NavItems } from './nav-items';
import { QuestionBadge } from './question-badge';
import { SidebarFrame } from './sidebar-frame';

const BADGE = (
  <Suspense fallback={null}>
    <QuestionBadge variant="side" />
  </Suspense>
);
const INACTIVE = <NavItems items={NAV_ITEMS} variant="side" pathname={null} questionsBadge={BADGE} />;

/** Desktop navigation from 1024 px, in a frame that scrolls on its own (SidebarFrame). */
export function Sidebar() {
  return (
    <SidebarFrame>
      <Link
        href="/"
        aria-label="Nett, home"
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
    </SidebarFrame>
  );
}
