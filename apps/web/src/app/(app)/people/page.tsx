import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SectionSkeleton } from '@/components/home/section-skeleton';
import { AddPersonSheet } from '@/components/people/add-person-sheet';
import { PeopleContent } from '@/components/people/people-content';

export const metadata: Metadata = { title: 'People' };

const FALLBACK = <SectionSkeleton label="Loading people" rows={3} />;

export default function PeoplePage() {
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex flex-col gap-2">
          <h1 className="text-3xl font-semibold tracking-tight">People</h1>
          <p className="max-w-prose text-muted-foreground">
            Who owes you, whom you owe, and settling up either way.
          </p>
        </div>
        <AddPersonSheet />
      </header>
      <Suspense fallback={FALLBACK}>
        <PeopleContent />
      </Suspense>
    </div>
  );
}
