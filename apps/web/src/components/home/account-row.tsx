import { ChevronRight } from 'lucide-react';
import Link from 'next/link';
import type { AccountSummary } from '@nett/server/contracts.ts';
import { Chip } from '@/components/nett/chip';
import { NameAmountRow } from '@/components/nett/name-amount-row';
import { PlaceFigure } from '@/components/nett/place-figure';
import { UnknownBalanceNote } from '@/components/nett/unknown-balance-note';
import { accountRowView } from '@/lib/home/account-row';
import type { InvestmentView } from '@/lib/home/investments';

interface AccountRowProps {
  account: AccountSummary;
  today: string;
  /** An investment place's holdings: its valued figure and kind (D-038). */
  investment?: InvestmentView;
}

/**
 * Name and figure (the figure moves under the name when they cannot share a line); then, for a
 * balance no statement anchors, what moved since tracking began; then what the place is and how
 * fresh its figure is. The link is named by the account and described by its figure first, so the
 * balance is read with it; it leads to the account's own timeline.
 *
 * A balance no statement anchors says "Balance unknown" (never the SMS movement, which read as a
 * negative balance) and carries "Import a statement" inside the row, under the name (owner, 9 Dec
 * 2026, N6: the iPhone app's row).
 */
export function AccountRow({ account, today, investment }: AccountRowProps) {
  const nameId = `account-${account.id}`;
  const figureId = `account-${account.id}-figure`;
  const noteId = `account-${account.id}-note`;
  const descId = `account-${account.id}-desc`;
  const { shown, known, detail, chips } = accountRowView(account, investment, today);
  const facts = detail !== null || chips.length > 0;
  const describedBy = [figureId, known ? null : noteId, facts ? descId : null]
    .filter((id) => id !== null)
    .join(' ');
  return (
    <li className="relative transition-colors duration-[var(--nett-dur-fast)] has-[>a:active]:bg-muted has-[>a:hover]:bg-muted">
      <Link
        href={`/timeline?account=${account.id}`}
        aria-labelledby={nameId}
        aria-describedby={describedBy}
        className={`flex items-start gap-2 px-4 pt-3 focus-visible:-outline-offset-2 ${known ? 'pb-3' : 'pb-1'}`}
      >
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <NameAmountRow>
            <span id={nameId} className="font-medium">
              {account.name}
            </span>
            <PlaceFigure id={figureId} account={shown} size="lg" />
          </NameAmountRow>
          <UnknownBalanceNote id={noteId} account={shown} today={today} />
          {facts ? (
            <div id={descId} className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
              {detail === null ? null : <span className="text-sm text-subtle">{detail}</span>}
              {chips.map((chip) => (
                <Chip key={chip.label} kind={chip.kind}>
                  {chip.label}
                </Chip>
              ))}
            </div>
          ) : null}
        </div>
        <ChevronRight aria-hidden="true" className="mt-1 -mr-1 size-4 shrink-0 text-subtle" />
      </Link>
      {/* A sibling, not inside the row link (links never nest), drawn inside the row under the name. */}
      {known ? null : (
        <div className="px-4 pb-1.5">
          <Link
            href="/import"
            aria-describedby={nameId}
            className="inline-flex min-h-11 items-center rounded-md text-sm font-medium text-positive underline-offset-4 transition-opacity duration-[var(--nett-dur-fast)] hover:underline active:opacity-70"
          >
            Import a statement
          </Link>
        </div>
      )}
    </li>
  );
}
