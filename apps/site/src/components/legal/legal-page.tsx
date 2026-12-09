import type { ReactElement, ReactNode } from 'react';
import { PageShell } from '@/components/layout/page-shell';
import { Prose } from '@/components/prose/prose';
import { Notice } from '@/components/state/notice';
import { LegalLinks } from './legal-links';
import styles from './legal.module.css';
import { Placeholder } from './placeholder';

interface LegalPageProps {
  title: string;
  /** One line under the title: what the page is for. */
  lead: string;
  children: ReactNode;
}

/** On the slab, before the title: the first thing a reader meets on a legal page. */
export const DRAFT_KICKER = 'Draft, pending lawyer review';

/** The day the drafts on this website were last changed. */
const DRAFT_DATE = '10 December 2026';

/**
 * Privacy, Terms and Help (D-108): one column, and a draft from top to bottom. The pages are
 * public, so nobody may read a draft as terms that bind anyone: the status sits before the title,
 * the notice opens the page, and every gap for the owner or counsel is a visible placeholder.
 */
export function LegalPage({ title, lead, children }: LegalPageProps): ReactElement {
  return (
    <PageShell title={title} lead={lead} narrow kicker={DRAFT_KICKER}>
      <div className={styles.stack}>
        <Notice title="Draft for review: not yet in effect" label="Draft status">
          <p>
            A lawyer has not reviewed this page and Nett’s owner has not approved it. Its wording will change.
            It does not bind you or Nett until it says it is in effect. Text in [BRACKETS] is still to be
            filled in.
          </p>
        </Notice>
        <Prose>
          <p className={styles.dates}>
            Draft of {DRAFT_DATE}. In effect from <Placeholder>DATE, ONCE APPROVED</Placeholder>.
          </p>
          {children}
        </Prose>
        <LegalLinks />
      </div>
    </PageShell>
  );
}
