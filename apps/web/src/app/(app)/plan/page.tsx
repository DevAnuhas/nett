import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { SectionSkeleton } from '@/components/home/section-skeleton';
import { PlanContent } from '@/components/plan/plan-content';
import { RecurringSection } from '@/components/plan/recurring-section';

export const metadata: Metadata = { title: 'Plan' };

const FALLBACK = <SectionSkeleton label="Loading your plan" rows={4} />;
const SECTIONS = [
  { id: 'payday', label: 'Payday' },
  { id: 'caps', label: 'Caps' },
  { id: 'goals', label: 'Goals' },
  { id: 'holdings', label: 'Holdings' },
  { id: 'projects', label: 'Projects' },
  { id: 'shared-bills', label: 'Shared bills' },
] as const;

export default function PlanPage() {
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
      <header className="flex flex-col gap-3">
        <h1 className="text-3xl font-semibold tracking-tight">Plan</h1>
        <p className="max-w-prose text-muted-foreground">
          How payday is shared out, the limits you set, and what you are saving for.
        </p>
        <nav
          aria-label="Plan sections"
          className="-mx-[var(--nett-gutter)] -mt-1 flex gap-2 overflow-x-auto px-[var(--nett-gutter)] py-1"
        >
          {SECTIONS.map((s) => (
            <Link
              key={s.id}
              href={`#${s.id}`}
              className="relative inline-flex min-h-9 shrink-0 items-center rounded-full border px-3.5 text-sm text-muted-foreground before:absolute before:inset-x-0 before:-inset-y-1 before:content-[''] hover:bg-muted hover:text-foreground"
            >
              {s.label}
            </Link>
          ))}
        </nav>
      </header>
      <Suspense fallback={FALLBACK}>
        <PlanContent />
      </Suspense>
      <Suspense>
        <RecurringSection />
      </Suspense>
    </div>
  );
}
