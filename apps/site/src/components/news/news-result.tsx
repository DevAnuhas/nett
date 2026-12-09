import type { ReactElement } from 'react';
import { PageShell } from '@/components/layout/page-shell';
import { Status } from '@/components/state/status';
import { ChevronLink } from '@/components/ui/chevron-link';

interface NewsResultProps {
  kind: 'done' | 'mail' | 'attention';
  /** What happened: the page's h1. */
  title: string;
  lead: string;
  /** What it means and what to do, one paragraph each. */
  text: readonly string[];
  /** Offer the form again: for an address that did not go through, or a link that has expired. */
  again?: boolean;
}

/** One of the pages the `news` function sends a reader back to. The same words for everyone who lands on it. */
export function NewsResult({ kind, title, lead, text, again = false }: NewsResultProps): ReactElement {
  return (
    <PageShell title={title} lead={lead} narrow>
      <Status kind={kind} text={text}>
        {again ? <ChevronLink href="#news">Sign up again</ChevronLink> : null}
        <ChevronLink href="/">Back to Home</ChevronLink>
      </Status>
    </PageShell>
  );
}
