import type { AccountSummary } from '@nett/server/contracts.ts';
import { List } from '@/components/nett/list';
import type { InvestmentView } from '@/lib/home/investments';
import { AccountRow } from './account-row';

interface AccountListProps {
  accounts: readonly AccountSummary[];
  today: string;
  labelledBy?: string;
  /** Investment places' holdings, by place id. */
  investments?: ReadonlyMap<string, InvestmentView>;
}

/** Money places with their figure and how fresh it is. Each row opens that account. */
export function AccountList({ accounts, today, labelledBy, investments }: AccountListProps) {
  return (
    <List aria-labelledby={labelledBy}>
      {accounts.map((account) => (
        <AccountRow
          key={account.id}
          account={account}
          today={today}
          investment={investments?.get(account.id)}
        />
      ))}
    </List>
  );
}
