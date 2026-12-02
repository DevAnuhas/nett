import { Suspense } from 'react';
import { ActiveNavItems } from './active-nav-items';
import { NavItems } from './nav-items';
import { QuestionBadge } from './question-badge';

const BADGE = (
  <Suspense fallback={null}>
    <QuestionBadge variant="tab" />
  </Suspense>
);
const INACTIVE = <NavItems variant="tab" pathname={null} questionsBadge={BADGE} />;

/** Phone navigation, pinned to the bottom above the home indicator. Hidden from 1024 px. */
export function TabBar() {
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-40 border-t bg-background/92 pb-[env(safe-area-inset-bottom)] backdrop-blur-md lg:hidden"
    >
      <div className="mx-auto flex h-[var(--nett-tabbar-height)] max-w-xl items-stretch gap-1 px-2 py-1">
        <Suspense fallback={INACTIVE}>
          <ActiveNavItems variant="tab" questionsBadge={BADGE} />
        </Suspense>
      </div>
    </nav>
  );
}
