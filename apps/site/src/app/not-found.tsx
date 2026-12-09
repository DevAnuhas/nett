import type { Metadata } from 'next';
import type { ReactElement } from 'react';
import { PageShell } from '@/components/layout/page-shell';
import { Status } from '@/components/state/status';
import { ButtonLink } from '@/components/ui/button-link';
import { ChevronLink } from '@/components/ui/chevron-link';

export const metadata: Metadata = { title: 'Not found', robots: { index: false } };

const TEXT = ['The address may be mistyped, or the page may have moved. Nothing else is wrong.'];

/** Any address the website does not have: the same slab and sheet as every page, never the framework's default. */
export default function NotFound(): ReactElement {
  return (
    <PageShell title="Nothing here" lead="This page does not exist, or the link is out of date." narrow>
      <Status kind="attention" text={TEXT}>
        <ButtonLink href="/" variant="primary">
          Go to Home
        </ButtonLink>
        <ChevronLink href="/support">Help and support</ChevronLink>
      </Status>
    </PageShell>
  );
}
