import type { AccountSummary } from '@nett/server/contracts.ts';
import { Amount } from '@/components/nett/amount';
import { NameAmountRow } from '@/components/nett/name-amount-row';
import { groupAccounts, notCountedText } from '@/lib/home/account-groups';
import type { InvestmentView } from '@/lib/home/investments';
import { AccountList } from './account-list';

interface AccountGroupsProps {
  accounts: readonly AccountSummary[];
  today: string;
  /** Investment places' holdings, by place id: rows and totals show their valued figure (D-038). */
  investments?: ReadonlyMap<string, InvestmentView>;
}

/**
 * Everyday money and Savings & investments, each with a quiet total that says what it covers:
 * places whose balance is unknown are left out of it, and the header says how many under the total
 * (owner, 9 Dec 2026). No charts, no net worth.
 */
export function AccountGroups({ accounts, today, investments }: AccountGroupsProps) {
  return (
    <div className="flex flex-col gap-5">
      {groupAccounts(accounts, (a) => investments?.get(a.id)?.value ?? a.balances).map((group) => {
        const headingId = `accounts-${group.key}`;
        const notCounted = notCountedText(group.leftOut);
        return (
          <div key={group.key} className="flex flex-col gap-2">
            <NameAmountRow className="px-1 text-sm">
              <h3 id={headingId} className="text-base font-semibold text-foreground">
                {group.title}
              </h3>
              <div className="flex flex-col items-end">
                {group.totals.map((total) => (
                  <span key={total.currency}>
                    <span className="sr-only">Total </span>
                    <Amount value={total} size="sm" className="font-medium" />
                  </span>
                ))}
                {notCounted === null ? null : <span className="text-xs text-subtle">{notCounted}</span>}
              </div>
            </NameAmountRow>
            <AccountList
              accounts={group.accounts}
              today={today}
              labelledBy={headingId}
              investments={investments}
            />
          </div>
        );
      })}
    </div>
  );
}
