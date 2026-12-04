import Link from 'next/link';
import type { ReactNode } from 'react';
import { Wordmark } from '@/components/nett/wordmark';
import { DraftMarker } from './draft-marker';
import { LegalLinks } from './legal-links';
import { Placeholder } from './placeholder';

interface LegalPageProps {
  title: string;
  /** One line under the title: what the page is for. */
  lead: string;
  children: ReactNode;
}

/** Terms, Privacy and Support (D-108): public, readable signed out, one column, the draft marker first. */
export function LegalPage({ title, lead, children }: LegalPageProps) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col gap-10 px-[var(--nett-gutter)] py-12">
      <Link href="/" aria-label="Nett home" className="self-start rounded-md">
        <Wordmark size="md" />
      </Link>
      <DraftMarker />
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
        <p className="text-muted-foreground">{lead}</p>
        <p className="text-sm text-muted-foreground">
          Draft of 4 December 2026. In effect from <Placeholder>date, once approved</Placeholder>.
        </p>
      </header>
      {children}
      <footer className="border-t pt-6">
        <LegalLinks />
      </footer>
    </main>
  );
}
