import type { Money } from '@nett/core/types.ts';
import type { AccountSummary } from '@nett/server/contracts.ts';
import { Amount } from '@/components/nett/amount';
import { groupAccounts } from '@/lib/home/account-groups';
import { AccountList } from './account-list';

interface AccountGroupsProps {
  accounts: readonly AccountSummary[];
  today: string;
  /** The figure a row shows (investments: their valued figure). Defaults to the ledger balance. */
  shown?: (account: AccountSummary) => readonly Money[];
}

function leftOutNote(count: number): string {
  return count === 1
    ? '1 account without a statement is not in this total.'
    : `${count} accounts without a statement are not in this total.`;
}

/** Everyday money and Savings & investments, each with a quiet total. No charts, no net worth. */
export function AccountGroups({ accounts, today, shown }: AccountGroupsProps) {
  return (
    <div className="flex flex-col gap-5">
      {groupAccounts(accounts, shown).map((group) => {
        const headingId = `accounts-${group.key}`;
        return (
          <div key={group.key} className="flex flex-col gap-2">
            <div className="flex items-baseline justify-between gap-3 px-1">
              <h3 id={headingId} className="text-sm font-medium text-muted-foreground">
                {group.title}
              </h3>
              <span className="flex flex-col items-end text-sm text-muted-foreground">
                {group.totals.map((total) => (
                  <span key={total.currency}>
                    <span className="sr-only">Total </span>
                    <Amount value={total} size="sm" className="font-medium" />
                  </span>
                ))}
              </span>
            </div>
            <AccountList accounts={group.accounts} today={today} labelledBy={headingId} shown={shown} />
            {group.leftOut === 0 ? null : (
              <p className="px-1 text-xs text-subtle">{leftOutNote(group.leftOut)}</p>
            )}
          </div>
        );
      })}
    </div>
  );
}
