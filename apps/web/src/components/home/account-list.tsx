import type { Money } from '@nett/core/types.ts';
import type { AccountSummary } from '@nett/server/contracts.ts';
import { List } from '@/components/nett/list';
import { AccountRow } from './account-row';

interface AccountListProps {
  accounts: readonly AccountSummary[];
  today: string;
  labelledBy?: string;
  /** The figure each row shows, when not its ledger balance (see AccountGroups). */
  shown?: (account: AccountSummary) => readonly Money[];
}

/** Money places with their balance and how far it is verified. Each row opens that account. */
export function AccountList({ accounts, today, labelledBy, shown }: AccountListProps) {
  return (
    <List aria-labelledby={labelledBy}>
      {accounts.map((account) => (
        <AccountRow key={account.id} account={account} today={today} shown={shown} />
      ))}
    </List>
  );
}
