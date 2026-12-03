import { ChevronRight } from 'lucide-react';
import Link from 'next/link';
import type { AccountSummary } from '@nett/server/contracts.ts';
import { Chip } from '@/components/nett/chip';
import { ImportForBalance } from '@/components/nett/import-for-balance';
import { PlaceFigure } from '@/components/nett/place-figure';
import { accountDetail, balanceIsKnown } from '@/lib/format/account';
import { freshnessChips } from '@/lib/format/freshness';
import { asShown } from '@/lib/home/account-groups';
import type { InvestmentView } from '@/lib/home/investments';

interface AccountRowProps {
  account: AccountSummary;
  today: string;
  /** An investment place's holdings: its valued figure and kind (D-038). */
  investment?: InvestmentView;
}

/**
 * Name and figure on one line; below it, across the full width, what the place is and how fresh
 * its figure is. The link is named by the account alone (the rest is its description) and leads
 * to the account's own timeline. A place known only from SMS shows its movement, not a balance,
 * and offers the statement import that gives the real one.
 */
export function AccountRow({ account, today, investment }: AccountRowProps) {
  const nameId = `account-${account.id}`;
  const descId = `account-${account.id}-desc`;
  const chips = freshnessChips(account, investment ?? null, today);
  const detail = investment?.label ?? accountDetail(account);
  return (
    <li className="relative">
      <Link
        href={`/timeline?account=${account.id}`}
        aria-labelledby={nameId}
        aria-describedby={descId}
        className="flex items-center gap-2 px-4 py-3 transition-colors duration-[var(--nett-dur-fast)] hover:bg-muted active:bg-muted focus-visible:-outline-offset-2"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex items-baseline justify-between gap-3">
            <span id={nameId} className="min-w-0 font-medium break-words">
              {account.name}
            </span>
            <PlaceFigure account={asShown(account, investment?.value)} today={today} size="lg" />
          </span>
          <span id={descId} className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
            {/* "Cash" under an account named "Cash" says nothing twice. */}
            {detail === account.name ? null : <span className="text-sm text-subtle">{detail}</span>}
            {chips.map((chip) => (
              <Chip key={chip.label} kind={chip.kind}>
                {chip.label}
              </Chip>
            ))}
          </span>
        </span>
        <ChevronRight aria-hidden="true" className="-mr-1 size-4 shrink-0 text-subtle" />
      </Link>
      {/* A sibling, not inside the row link: links never nest. */}
      {balanceIsKnown(account) ? null : <ImportForBalance className="-mt-2 mb-1 px-4" />}
    </li>
  );
}
