import type { AccountSummary } from '@nett/server/contracts.ts';
import { List } from '@/components/nett/list';
import { AccountRow } from './account-row';

interface AccountListProps {
  accounts: readonly AccountSummary[];
  today: string;
  labelledBy?: string;
}

/** Money places with their balance and how far it is verified. Each row opens that account. */
export function AccountList({ accounts, today, labelledBy }: AccountListProps) {
  return (
    <List aria-labelledby={labelledBy}>
      {accounts.map((account) => (
        <AccountRow key={account.id} account={account} today={today} />
      ))}
    </List>
  );
}
