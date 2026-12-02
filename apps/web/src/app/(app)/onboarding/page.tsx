import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SectionSkeleton } from '@/components/home/section-skeleton';
import { OnboardingContent } from '@/components/onboarding/onboarding-content';

export const metadata: Metadata = { title: 'Set up nett' };

const FALLBACK = <SectionSkeleton label="Loading setup" rows={3} />;

/** Four steps, any order, offered on Home until done or dismissed. */
export default function OnboardingPage({ searchParams }: PageProps<'/onboarding'>) {
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col">
      <Suspense fallback={FALLBACK}>
        <OnboardingContent searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
