'use client';
import type { ReactElement } from 'react';
import { PageShell } from '@/components/layout/page-shell';
import { RetryButton } from '@/components/state/retry-button';
import { Status } from '@/components/state/status';
import { inter, outfit } from './fonts';
import './globals.css';

const TEXT = [
  'The website could not be shown. That is a fault on Nett’s side, not something you did.',
  'Try again in a moment. Your ledger is not on this website, so nothing in it is affected.',
];

/**
 * The root layout itself failed. This replaces it, so it brings its own document, fonts and styles,
 * and stays on the design system with no header or footer to lean on.
 */
export default function GlobalError({ retry }: { error: unknown; retry: () => void }): ReactElement {
  return (
    <html lang="en" className={`${outfit.variable} ${inter.variable}`}>
      <head>
        <title>Something went wrong – Nett</title>
      </head>
      <body>
        <PageShell title="Something went wrong" lead="The website could not be shown." narrow>
          <Status kind="attention" text={TEXT}>
            <RetryButton retry={retry} />
          </Status>
        </PageShell>
      </body>
    </html>
  );
}
