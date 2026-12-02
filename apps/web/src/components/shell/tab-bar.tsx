import { Suspense } from 'react';
import { NAV_ITEMS } from '@/lib/nav';
import { NavLink } from './nav-link';
import { QuestionBadge } from './question-badge';

/** Phone navigation, pinned to the bottom above the home indicator. Hidden from 1024 px. */
export function TabBar() {
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-40 border-t bg-background/92 pb-[env(safe-area-inset-bottom)] backdrop-blur-md lg:hidden"
    >
      <div className="mx-auto flex h-[var(--nett-tabbar-height)] max-w-xl items-stretch gap-1 px-2 py-1">
        {NAV_ITEMS.map((item) => (
          <NavLink key={item.href} item={item} variant="tab">
            {item.icon === 'questions' ? (
              <Suspense fallback={null}>
                <QuestionBadge variant="tab" />
              </Suspense>
            ) : null}
          </NavLink>
        ))}
      </div>
    </nav>
  );
}
