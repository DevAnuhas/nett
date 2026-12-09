import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SectionSkeleton } from '@/components/home/section-skeleton';
import { HeldBankMessages } from '@/components/questions/held-bank-messages';
import { QuestionsPageContent } from '@/components/questions/questions-page-content';
import { RecurringSuggestions } from '@/components/questions/recurring-suggestions';

export const metadata: Metadata = { title: 'Questions' };

const FALLBACK = <SectionSkeleton label="Loading questions" rows={3} />;

export default function QuestionsPage({ searchParams }: PageProps<'/questions'>) {
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 tabIndex={-1} className="text-3xl font-semibold tracking-tight">
          Questions
        </h1>
        <p className="max-w-prose text-muted-foreground">
          Short answers that keep your ledger exact. Each answer is remembered, so the same question does not
          come back.
        </p>
      </header>
      <Suspense fallback={FALLBACK}>
        <QuestionsPageContent searchParams={searchParams} />
      </Suspense>
      <Suspense>
        <HeldBankMessages />
      </Suspense>
      <Suspense>
        <RecurringSuggestions />
      </Suspense>
    </div>
  );
}
