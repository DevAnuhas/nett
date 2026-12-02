import { Suspense } from 'react';
import { FastAddButton } from '@/components/fast-add/fast-add-button';
import { TAB_END, TAB_START } from '@/lib/nav';
import { ActiveNavItems } from './active-nav-items';
import { MoreSheet } from './more-sheet';
import { MoreTab } from './more-tab';
import { NavItems } from './nav-items';
import { QuestionBadge } from './question-badge';

const BADGE = (
  <Suspense fallback={null}>
    <QuestionBadge variant="tab" />
  </Suspense>
);
const START_INACTIVE = <NavItems items={TAB_START} variant="tab" pathname={null} questionsBadge={null} />;
const END_INACTIVE = <NavItems items={TAB_END} variant="tab" pathname={null} questionsBadge={BADGE} />;
const MORE_INACTIVE = <MoreSheet pathname={null} />;

/** Phone navigation: Home, Timeline, add, Questions, More. Hidden from 1024 px. */
export function TabBar() {
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-40 border-t bg-background/92 pb-[env(safe-area-inset-bottom)] backdrop-blur-md lg:hidden"
    >
      <div className="mx-auto flex h-[var(--nett-tabbar-height)] max-w-xl items-stretch gap-1 px-2 py-1">
        <Suspense fallback={START_INACTIVE}>
          <ActiveNavItems items={TAB_START} variant="tab" questionsBadge={null} />
        </Suspense>
        <FastAddButton variant="tab" />
        <Suspense fallback={END_INACTIVE}>
          <ActiveNavItems items={TAB_END} variant="tab" questionsBadge={BADGE} />
        </Suspense>
        <Suspense fallback={MORE_INACTIVE}>
          <MoreTab />
        </Suspense>
      </div>
    </nav>
  );
}
