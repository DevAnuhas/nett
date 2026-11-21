import Link from 'next/link';
import { Suspense } from 'react';
import { Wordmark } from '@/components/nett/wordmark';
import { NAV_ITEMS } from '@/lib/nav';
import { AccountMenu } from './account-menu';
import { NavLink } from './nav-link';
import { QuestionBadge } from './question-badge';

/** Desktop navigation from 1024 px. */
export function Sidebar() {
  return (
    <aside className="fixed inset-y-0 left-0 z-30 hidden w-[var(--nett-sidebar-width)] flex-col border-r px-4 py-6 lg:flex">
      <Link
        href="/"
        aria-label="nett, home"
        className="mb-8 flex min-h-10 items-center self-start rounded-md px-3"
      >
        <Wordmark size="sm" />
      </Link>
      <nav aria-label="Main" className="flex flex-col gap-1">
        {NAV_ITEMS.map((item) => (
          <NavLink key={item.href} item={item} variant="side">
            {item.icon === 'questions' ? (
              <Suspense fallback={null}>
                <QuestionBadge variant="side" />
              </Suspense>
            ) : null}
          </NavLink>
        ))}
      </nav>
      <div className="mt-auto">
        <AccountMenu variant="sidebar" />
      </div>
    </aside>
  );
}
