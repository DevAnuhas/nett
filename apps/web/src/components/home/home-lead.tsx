import { Suspense } from 'react';
import { HeroSkeleton } from './hero-skeleton';
import { HomeFailureNotice } from './home-failure-notice';
import { SafeToSpendHero } from './safe-to-spend-hero';

const HERO_FALLBACK = <HeroSkeleton />;

/** The top of Home: the failure notice when several sections failed (S9), then the hero. */
export function HomeLead() {
  return (
    <>
      <Suspense fallback={null}>
        <HomeFailureNotice />
      </Suspense>
      <Suspense fallback={HERO_FALLBACK}>
        <SafeToSpendHero />
      </Suspense>
    </>
  );
}
