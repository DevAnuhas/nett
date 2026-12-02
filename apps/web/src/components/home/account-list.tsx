import type { AccountSummary } from '@nett/server/contracts.ts';
import { Amount } from '@/components/nett/amount';
import { Chip } from '@/components/nett/chip';
import { List } from '@/components/nett/list';
import { ListRow } from '@/components/nett/list-row';
import { ListRowText } from '@/components/nett/list-row-text';
import { accountDetail, balanceIsEstimated } from '@/lib/format/account';
import { verificationChips } from '@/lib/format/verification';

interface AccountListProps {
  accounts: readonly AccountSummary[];
  today: string;
  labelledBy?: string;
}

/** Money places with their balance and how far it is verified. Each row opens that account's timeline. */
export function AccountList({ accounts, today, labelledBy }: AccountListProps) {
  return (
    <List aria-labelledby={labelledBy}>
      {accounts.map((account) => {
        const estimated = balanceIsEstimated(account);
        return (
          <ListRow key={account.id} href={`/timeline?account=${account.id}`}>
            <ListRowText title={account.name} detail={accountDetail(account)}>
              {verificationChips(account.verification, today).map((chip) => (
                <Chip key={chip.kind} kind={chip.kind}>
                  {chip.label}
                </Chip>
              ))}
            </ListRowText>
            <span className="flex flex-col items-end gap-0.5 self-start pt-0.5">
              {account.balances.map((balance) => (
                <Amount key={balance.currency} value={balance} estimated={estimated} size="lg" />
              ))}
            </span>
          </ListRow>
        );
      })}
    </List>
  );
}
