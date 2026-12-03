import { CountCash } from '@/components/cash/count-cash';
import { Chip } from '@/components/nett/chip';
import { ImportForBalance } from '@/components/nett/import-for-balance';
import { PlaceFigure } from '@/components/nett/place-figure';
import { isCashWallet } from '@/lib/cash/summary';
import { loadBalances, loadInvestments } from '@/lib/data/home';
import { accountDetail, balanceIsKnown } from '@/lib/format/account';
import { freshnessChips } from '@/lib/format/freshness';
import { asShown } from '@/lib/home/account-groups';
import { TIMELINE_TITLE_ID } from './timeline-title';

interface AccountHeaderProps {
  accountId: string;
  today: string;
}

/**
 * The account a timeline is filtered to: balance, how far it is verified (the same chips as Home),
 * and "Count cash" on the cash wallet. The name is the page heading (TimelineTitle), which also
 * names this card. Renders nothing for a place that is not a balance.
 */
export async function AccountHeader({ accountId, today }: AccountHeaderProps) {
  const [balances, investments] = await Promise.all([loadBalances(), loadInvestments()]);
  const account = balances.ok ? balances.data.find((a) => a.id === accountId) : undefined;
  if (account === undefined) return null;
  const investment = investments?.get(account.id);
  const chips = freshnessChips(account, investment?.holdingKind ?? null, today);
  return (
    <section
      aria-labelledby={TIMELINE_TITLE_ID}
      className="flex flex-col gap-3 rounded-lg border bg-card p-4"
    >
      {/* The name is the page heading above; the balance gets the card's full width, so neither is cut. */}
      <div className="self-start">
        <PlaceFigure account={asShown(account, investment?.value)} today={today} size="lg" />
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <p className="text-sm text-subtle">{investment?.label ?? accountDetail(account)}</p>
        {chips.map((chip) => (
          <Chip key={chip.kind} kind={chip.kind}>
            {chip.label}
          </Chip>
        ))}
      </div>
      {balanceIsKnown(account) ? null : <ImportForBalance className="-my-2" />}
      {isCashWallet(account) ? <CountCash accountId={account.id} /> : null}
    </section>
  );
}
