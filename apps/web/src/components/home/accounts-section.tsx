import { ArrowDownToLine } from 'lucide-react';
import Link from 'next/link';
import { EmptyState } from '@/components/nett/empty-state';
import { ErrorState } from '@/components/nett/error-state';
import { SectionHeader } from '@/components/nett/section-header';
import { Button } from '@/components/ui/button';
import { hiddenByHomeNotice, loadBalances, loadInvestments } from '@/lib/data/home';
import { getViewer } from '@/lib/data/viewer';
import { AccountGroups } from './account-groups';

// Outline, not filled: Home's one primary is "Continue setup" while setup is unfinished (UI run 6).
const IMPORT_ACTION = (
  <Button asChild variant="outline">
    <Link href="/import">
      <ArrowDownToLine aria-hidden="true" />
      Import a statement
    </Link>
  </Button>
);

export async function AccountsSection() {
  const [result, viewer, investments] = await Promise.all([loadBalances(), getViewer(), loadInvestments()]);
  if (await hiddenByHomeNotice(result)) return null;
  return (
    <section aria-labelledby="accounts">
      <SectionHeader id="accounts" title="Accounts" />
      {!result.ok && <ErrorState error={result.error} compact />}
      {result.ok && result.data.length === 0 && (
        <EmptyState title="No accounts yet" actions={IMPORT_ACTION}>
          Import a bank statement. Nett sets up the account and verifies every balance to the cent.
        </EmptyState>
      )}
      {result.ok && result.data.length > 0 && (
        <AccountGroups accounts={result.data} today={viewer.today} investments={investments} />
      )}
    </section>
  );
}
