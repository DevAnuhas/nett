import { ChevronLeft } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { SectionSkeleton } from '@/components/home/section-skeleton';
import { ShortcutGuideContent } from '@/components/shortcut/shortcut-guide-content';

export const metadata: Metadata = { title: 'Connect your iPhone' };

const FALLBACK = <SectionSkeleton label="Loading the steps" rows={4} />;

export default function ShortcutPage({ searchParams }: PageProps<'/settings/shortcut'>) {
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-8">
      <header className="flex flex-col gap-2">
        <Link
          href="/settings"
          className="-ml-1 inline-flex min-h-11 items-center gap-1 self-start text-sm font-medium text-muted-foreground hover:text-foreground"
        >
          <ChevronLeft aria-hidden="true" className="size-4" />
          Settings
        </Link>
        <h1 className="text-3xl font-semibold tracking-tight">Connect your iPhone</h1>
        <p className="max-w-prose text-muted-foreground">
          Your iPhone sends each bank alert to nett the moment it arrives, so spending shows up within
          seconds. About two minutes, once per iPhone.
        </p>
      </header>
      <Suspense fallback={FALLBACK}>
        <ShortcutGuideContent searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
