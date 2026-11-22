import { CountCash } from '@/components/cash/count-cash';
import { Chip } from '@/components/nett/chip';
import { ImportForBalance } from '@/components/nett/import-for-balance';
import { PlaceFigure } from '@/components/nett/place-figure';
import { isCashWallet } from '@/lib/cash/summary';
import { loadBalances } from '@/lib/data/home';
import { accountDetail, balanceIsKnown } from '@/lib/format/account';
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
  return (
    <section aria-labelledby="account-title" className="flex flex-col gap-3 rounded-lg border bg-card p-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="account-title" className="truncate text-xl font-semibold">
          {account.name}
        </h2>
        <PlaceFigure account={account} today={today} size="lg" />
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
      {balanceIsKnown(account) ? null : <ImportForBalance className="-my-2" />}
      {isCashWallet(account) ? <CountCash accountId={account.id} /> : null}
    </section>
  );
}
