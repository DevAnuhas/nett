import type { Metadata } from 'next';
import type { ReactElement } from 'react';
import { PageShell } from '@/components/layout/page-shell';
import { ConfirmForm } from '@/components/news/confirm-form';
import { Status } from '@/components/state/status';
import { tokenFromQuery } from '@/lib/news/token';

export const metadata: Metadata = {
  title: 'Confirm your subscription',
  robots: { index: false, follow: false },
  // The address of this page holds the token: it is never passed on to another site.
  referrer: 'no-referrer',
};

const TEXT = [
  'Press the button to get Nett news at the address this link was sent to.',
  'Nothing is sent until you do. If you did not ask for this, close the page: nothing will happen.',
];

/**
 * Where the confirmation email's link lands. It shows the same page for every token and checks
 * none, so it reveals nothing; only the button's post, to the `news` function, subscribes.
 */
export default async function NewsConfirmPage({
  searchParams,
}: PageProps<'/news/confirm'>): Promise<ReactElement> {
  const { t } = await searchParams;
  const token = tokenFromQuery(t);
  return (
    <PageShell
      title="Confirm your subscription"
      lead="One more step, so nobody can sign you up but you."
      narrow
    >
      <Status kind="mail" text={TEXT}>
        <ConfirmForm token={token} />
      </Status>
    </PageShell>
  );
}
