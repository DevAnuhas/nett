import Link from 'next/link';
import type { Money } from '@nett/core/types.ts';
import type { AccountSummary } from '@nett/server/contracts.ts';
import { Chip } from '@/components/nett/chip';
import { ImportForBalance } from '@/components/nett/import-for-balance';
import { PlaceFigure } from '@/components/nett/place-figure';
import { accountDetail, balanceIsKnown } from '@/lib/format/account';
import { asShown } from '@/lib/home/account-groups';
import { verificationChips } from '@/lib/format/verification';

interface AccountRowProps {
  account: AccountSummary;
  today: string;
  /** The figure to show when not the ledger balance (an investment's valued figure). */
  shown?: (account: AccountSummary) => readonly Money[];
}

/**
 * Name and balance on one line, then the detail, then the verification chips across the full
 * width so they never wrap because of the amount column. The link is named by the account alone
 * (the rest is its description), and leads to the account's own timeline. A place known only from
 * SMS shows its movement, not a balance, and offers the statement import that gives the real one.
 */
export function AccountRow({ account, today, shown }: AccountRowProps) {
  const nameId = `account-${account.id}`;
  const descId = `account-${account.id}-desc`;
  const chips = verificationChips(account.verification, today);
  const detail = accountDetail(account);
  return (
    <li className="relative">
      <Link
        href={`/timeline?account=${account.id}`}
        aria-labelledby={nameId}
        aria-describedby={descId}
        className="flex flex-col gap-1 px-4 py-3 transition-colors duration-[var(--nett-dur-fast)] hover:bg-muted focus-visible:-outline-offset-2"
      >
        <span className="flex items-baseline justify-between gap-3">
          <span id={nameId} className="min-w-0 font-medium break-words">
            {account.name}
          </span>
          <PlaceFigure account={asShown(account, shown)} today={today} size="lg" />
        </span>
        <span id={descId} className="flex flex-col gap-1.5">
          {/* "Cash" under an account named "Cash" says nothing twice. */}
          {detail === account.name ? null : <span className="text-sm text-subtle">{detail}</span>}
          {chips.length === 0 ? null : (
            <span className="flex flex-wrap gap-1.5">
              {chips.map((chip) => (
                <Chip key={chip.kind} kind={chip.kind}>
                  {chip.label}
                </Chip>
              ))}
            </span>
          )}
        </span>
      </Link>
      {/* A sibling, not inside the row link: links never nest. */}
      {balanceIsKnown(account) ? null : <ImportForBalance className="-mt-2 mb-1 px-4" />}
    </li>
  );
}
