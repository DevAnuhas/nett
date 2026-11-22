import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SectionSkeleton } from '@/components/home/section-skeleton';
import { SpendingContent } from '@/components/spending/spending-content';

export const metadata: Metadata = { title: 'Spending' };

const FALLBACK = <SectionSkeleton label="Loading spending" rows={5} />;

export default function SpendingPage({ searchParams }: PageProps<'/spending'>) {
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
      <h1 className="text-3xl font-semibold tracking-tight">Spending</h1>
      <Suspense fallback={FALLBACK}>
        <SpendingContent searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
