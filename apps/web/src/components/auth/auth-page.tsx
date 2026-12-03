import type { ReactNode } from 'react';
import { StateGlyph } from '@/components/nett/state-glyph';
import { Wordmark } from '@/components/nett/wordmark';

interface AuthPageProps {
  title: string;
  /** The line under the title. */
  lead: string;
  /** Mark the lead with the "verified" glyph (sign-in's promise). */
  verified?: boolean;
  children: ReactNode;
}

/** The narrow, centred page sign-in and the email link's landing share. */
export function AuthPage({ title, lead, verified = false, children }: AuthPageProps) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[420px] flex-col justify-center gap-10 px-[var(--nett-gutter)] py-12">
      <Wordmark size="md" />
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
        <p className="flex items-start gap-2 text-muted-foreground">
          {verified ? <StateGlyph kind="verified" size={18} className="mt-0.5" /> : null}
          {lead}
        </p>
      </header>
      {children}
    </main>
  );
}
