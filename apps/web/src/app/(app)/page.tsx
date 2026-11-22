import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AccountsSection } from '@/components/home/accounts-section';
import { HeroSkeleton } from '@/components/home/hero-skeleton';
import { InstallCard } from '@/components/home/install-card';
import { OnboardingCard } from '@/components/home/onboarding-card';
import { QuestionsSection } from '@/components/home/questions-section';
import { SafeToSpendHero } from '@/components/home/safe-to-spend-hero';
import { SectionSkeleton } from '@/components/home/section-skeleton';
import { SpendingSection } from '@/components/home/spending-section';

export const metadata: Metadata = { title: 'Home' };

const HERO_FALLBACK = <HeroSkeleton />;
const QUESTIONS_FALLBACK = <SectionSkeleton label="Loading questions" rows={2} />;
const ACCOUNTS_FALLBACK = <SectionSkeleton label="Loading accounts" rows={3} />;
const SPENDING_FALLBACK = <SectionSkeleton label="Loading this cycle" rows={4} />;

/**
 * Home: the safe-to-spend number first, open questions answerable in place, then accounts and
 * this cycle. Each section streams on its own and fails on its own.
 */
export default function HomePage() {
  return (
    <div className="grid grid-cols-1 gap-[var(--nett-section-gap)] lg:grid-cols-[minmax(0,1fr)_minmax(0,400px)] lg:gap-x-12">
      <div className="lg:col-start-1">
        <Suspense fallback={HERO_FALLBACK}>
          <SafeToSpendHero />
        </Suspense>
      </div>
      {/* One stack only: second on phones, a sticky column beside everything on desktop. */}
      <aside aria-label="Questions" className="lg:col-start-2 lg:row-span-5 lg:row-start-1">
        <div className="lg:sticky lg:top-10">
          <Suspense fallback={QUESTIONS_FALLBACK}>
            <QuestionsSection />
          </Suspense>
        </div>
      </aside>
      {/* After the questions on phones (daily work first); beside them, under the hero, on desktop. */}
      <div className="empty:hidden lg:col-start-1">
        <Suspense fallback={null}>
          <OnboardingCard />
        </Suspense>
      </div>
      <div className="lg:col-start-1">
        <Suspense fallback={ACCOUNTS_FALLBACK}>
          <AccountsSection />
        </Suspense>
      </div>
      <div className="lg:col-start-1">
        <Suspense fallback={SPENDING_FALLBACK}>
          <SpendingSection />
        </Suspense>
      </div>
      <div className="empty:hidden lg:col-start-1">
        <InstallCard />
      </div>
    </div>
  );
}
