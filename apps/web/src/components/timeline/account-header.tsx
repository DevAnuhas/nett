import { CountCash } from '@/components/cash/count-cash';
import { Chip } from '@/components/nett/chip';
import { ImportForBalance } from '@/components/nett/import-for-balance';
import { PlaceFigure } from '@/components/nett/place-figure';
import { UnknownBalanceNote } from '@/components/nett/unknown-balance-note';
import { isCashWallet } from '@/lib/cash/summary';
import { loadBalances, loadInvestments } from '@/lib/data/home';
import { accountRowView } from '@/lib/home/account-row';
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
  // What Home's row says about it (N6), so the two never disagree.
  const { shown, known, detail, chips } = accountRowView(account, investments?.get(account.id), today);
  return (
    <section
      aria-labelledby={TIMELINE_TITLE_ID}
      className="flex flex-col gap-3 rounded-lg border bg-card p-4"
    >
      {/* The name is the page heading above; the balance gets the card's full width, so neither is cut.
          A balance no statement anchors says so, with what moved under it, as on Home (N6). */}
      <div className="flex flex-col items-start gap-1">
        <PlaceFigure account={shown} size="lg" className="items-start" />
        <UnknownBalanceNote account={shown} today={today} />
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        {detail === null ? null : <p className="text-sm text-subtle">{detail}</p>}
        {chips.map((chip) => (
          <Chip key={chip.label} kind={chip.kind}>
            {chip.label}
          </Chip>
        ))}
      </div>
      {known ? null : <ImportForBalance className="-my-2" />}
      {isCashWallet(account) ? <CountCash accountId={account.id} /> : null}
    </section>
  );
}
