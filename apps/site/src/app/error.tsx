'use client';
import type { ReactElement } from 'react';
import { PageShell } from '@/components/layout/page-shell';
import { RetryButton } from '@/components/state/retry-button';
import { Status } from '@/components/state/status';
import { ChevronLink } from '@/components/ui/chevron-link';

const TEXT = [
  'The page could not be shown. That is a fault on Nett’s side, not something you did.',
  'Try again in a moment. Your ledger is not on this website, so nothing in it is affected.',
];

/**
 * A page failed to render. It says what you are looking at and what to do, in amber, with "Try
 * again" (docs/design/components.md, Error). The error itself is never shown: it is for Nett.
 */
export default function RouteError({ retry }: { error: unknown; retry: () => void }): ReactElement {
  return (
    <PageShell title="Something went wrong" lead="This page could not be shown." narrow>
      <Status kind="attention" text={TEXT}>
        <RetryButton retry={retry} />
        <ChevronLink href="/support">Help and support</ChevronLink>
      </Status>
    </PageShell>
  );
}
