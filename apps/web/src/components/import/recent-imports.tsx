import { ErrorState } from '@/components/nett/error-state';
import { List } from '@/components/nett/list';
import { ListRow } from '@/components/nett/list-row';
import { ListRowText } from '@/components/nett/list-row-text';
import { SectionHeader } from '@/components/nett/section-header';
import { loadImportStatus } from '@/lib/data/imports';
import { getViewer } from '@/lib/data/viewer';
import { formatPeriod } from '@/lib/format/dates';
import { ImportStatusChip } from './import-status-chip';
import { VerifiedAccounts } from './verified-accounts';

/** Where each account stands, and the last few imports. */
export async function RecentImports() {
  const [loaded, viewer] = await Promise.all([loadImportStatus(), getViewer()]);
  if (!loaded.ok) return <ErrorState error={loaded.error} compact />;
  const { accounts, imports } = loaded.data;
  return (
    <div className="flex flex-col gap-[var(--nett-section-gap)]">
      {accounts.length === 0 ? null : <VerifiedAccounts accounts={accounts} today={viewer.today} />}
      <section aria-labelledby="recent-imports">
        <SectionHeader id="recent-imports" title="Recent imports" />
        {imports.length === 0 ? (
          <p className="text-muted-foreground">
            No statements imported yet. Your first one sets up the account.
          </p>
        ) : (
          <List aria-labelledby="recent-imports">
            {imports.map((imp) => (
              <ListRow
                key={imp.importId ?? imp.createdAt}
                href={imp.importId === null ? undefined : `/import/${imp.importId}`}
              >
                <ListRowText
                  title={imp.account?.name ?? 'Unknown account'}
                  detail={
                    imp.periodStart === null || imp.periodEnd === null
                      ? undefined
                      : formatPeriod(imp.periodStart, imp.periodEnd, viewer.today)
                  }
                />
                <ImportStatusChip status={imp.status} />
              </ListRow>
            ))}
          </List>
        )}
      </section>
    </div>
  );
}
