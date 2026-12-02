import { CountCash } from '@/components/cash/count-cash';
import { Amount } from '@/components/nett/amount';
import { Chip } from '@/components/nett/chip';
import { isCashWallet } from '@/lib/cash/summary';
import { loadBalances } from '@/lib/data/home';
import { accountDetail, balanceIsEstimated } from '@/lib/format/account';
import { verificationChips } from '@/lib/format/verification';

interface AccountHeaderProps {
  accountId: string;
  today: string;
}

/**
 * The account a timeline is filtered to: name, balance, how far it is verified (the same chips as
 * Home), and "Count cash" on the cash wallet. Renders nothing for a place that is not a balance.
 */
export async function AccountHeader({ accountId, today }: AccountHeaderProps) {
  const balances = await loadBalances();
  const account = balances.ok ? balances.data.find((a) => a.id === accountId) : undefined;
  if (account === undefined) return null;
  const chips = verificationChips(account.verification, today);
  const estimated = balanceIsEstimated(account);
  return (
    <section aria-labelledby="account-title" className="flex flex-col gap-3 rounded-lg border bg-card p-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="account-title" className="truncate text-xl font-semibold">
          {account.name}
        </h2>
        <span className="flex shrink-0 flex-col items-end">
          {account.balances.map((balance) => (
            <Amount key={balance.currency} value={balance} estimated={estimated} size="lg" />
          ))}
        </span>
      </div>
      <p className="-mt-2 text-sm text-subtle">{accountDetail(account)}</p>
      {chips.length === 0 ? null : (
        <div className="flex flex-wrap gap-1.5">
          {chips.map((chip) => (
            <Chip key={chip.kind} kind={chip.kind}>
              {chip.label}
            </Chip>
          ))}
        </div>
      )}
      {isCashWallet(account) ? <CountCash accountId={account.id} /> : null}
    </section>
  );
}
