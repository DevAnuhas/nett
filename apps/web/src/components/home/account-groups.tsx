import type { AccountSummary } from '@nett/server/contracts.ts';
import { Amount } from '@/components/nett/amount';
import { groupAccounts } from '@/lib/home/account-groups';
import type { InvestmentView } from '@/lib/home/investments';
import { AccountList } from './account-list';

interface AccountGroupsProps {
  accounts: readonly AccountSummary[];
  today: string;
  /** Investment places' holdings, by place id: rows and totals show their valued figure (D-038). */
  investments?: ReadonlyMap<string, InvestmentView>;
}

function leftOutNote(count: number): string {
  return count === 1
    ? '1 account without a statement is not in this total.'
    : `${count} accounts without a statement are not in this total.`;
}

/** Everyday money and Savings & investments, each with a quiet total. No charts, no net worth. */
export function AccountGroups({ accounts, today, investments }: AccountGroupsProps) {
  return (
    <div className="flex flex-col gap-5">
      {groupAccounts(accounts, (a) => investments?.get(a.id)?.value ?? a.balances).map((group) => {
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
            <AccountList
              accounts={group.accounts}
              today={today}
              labelledBy={headingId}
              investments={investments}
            />
            {group.leftOut === 0 ? null : (
              <p className="px-1 text-xs text-subtle">{leftOutNote(group.leftOut)}</p>
            )}
          </div>
        );
      })}
    </div>
  );
}
