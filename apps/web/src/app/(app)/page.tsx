import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AccountsSection } from '@/components/home/accounts-section';
import { HomeLead } from '@/components/home/home-lead';
import { InstallCard } from '@/components/home/install-card';
import { OnboardingCard } from '@/components/home/onboarding-card';
import { QuestionsSection } from '@/components/home/questions-section';
import { SectionSkeleton } from '@/components/home/section-skeleton';
import { SpendingSection } from '@/components/home/spending-section';

export const metadata: Metadata = { title: 'Home' };

const QUESTIONS_FALLBACK = <SectionSkeleton label="Loading questions" rows={2} />;
const ACCOUNTS_FALLBACK = <SectionSkeleton label="Loading accounts" rows={3} />;
const SPENDING_FALLBACK = <SectionSkeleton label="Loading this cycle" rows={4} />;

/**
 * Home: the safe-to-spend number first, open questions answerable in place, then accounts and
 * this cycle. Each section streams on its own and fails on its own.
 *
 * Phones: one column in reading order (hero, questions, setup, accounts, this cycle). Desktop: the
 * hero and accounts on the left; questions with this cycle under them on the right, so neither
 * column leaves the other empty (design review 2). The questions are rendered once (right after
 * the hero in the DOM, spanning both desktop rows); only the static This cycle section is rendered
 * in two slots, one shown per layout. Rows are `auto 1fr` so the right column's height never opens
 * a gap under the hero.
 */
export default function HomePage() {
  return (
    <div className="flex flex-col gap-(--nett-section-gap) lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,400px)] lg:grid-rows-[auto_1fr] lg:items-start lg:gap-x-12">
      <div className="lg:col-start-1 lg:row-start-1">
        <HomeLead />
      </div>
      <div className="flex flex-col gap-(--nett-section-gap) lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:gap-6">
        <Suspense fallback={QUESTIONS_FALLBACK}>
          <QuestionsSection />
        </Suspense>
        <div className="hidden lg:block">
          <Suspense fallback={SPENDING_FALLBACK}>
            <SpendingSection slot="desktop" />
          </Suspense>
        </div>
      </div>
      <div className="flex flex-col gap-(--nett-section-gap) lg:col-start-1 lg:row-start-2 lg:gap-6">
        {/* After the questions on phones (daily work first); under the hero on desktop. */}
        <div className="empty:hidden">
          <Suspense fallback={null}>
            <OnboardingCard />
          </Suspense>
        </div>
        <Suspense fallback={ACCOUNTS_FALLBACK}>
          <AccountsSection />
        </Suspense>
        <div className="lg:hidden">
          <Suspense fallback={SPENDING_FALLBACK}>
            <SpendingSection slot="phone" />
          </Suspense>
        </div>
        <div className="empty:hidden">
          <InstallCard />
        </div>
      </div>
    </div>
  );
}
