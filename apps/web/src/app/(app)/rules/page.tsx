import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SectionSkeleton } from '@/components/home/section-skeleton';
import { RulesContent } from '@/components/rules/rules-content';

export const metadata: Metadata = { title: 'Rules' };

const FALLBACK = <SectionSkeleton label="Loading rules" rows={3} />;

export default function RulesPage() {
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">Rules</h1>
        <p className="max-w-prose text-muted-foreground">
          Every rule files transactions the way you answered once. Undo one and what it filed comes back to
          Questions.
        </p>
      </header>
      <Suspense fallback={FALLBACK}>
        <RulesContent />
      </Suspense>
    </div>
  );
}
