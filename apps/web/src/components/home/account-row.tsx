import Link from 'next/link';
import type { AccountSummary } from '@nett/server/contracts.ts';
import { Amount } from '@/components/nett/amount';
import { Chip } from '@/components/nett/chip';
import { accountDetail, balanceIsEstimated } from '@/lib/format/account';
import { verificationChips } from '@/lib/format/verification';

interface AccountRowProps {
  account: AccountSummary;
  today: string;
}

/**
 * Name and balance on one line, then the detail, then the verification chips across the full
 * width so they never wrap because of the amount column. The link is named by the account alone
 * (the rest is its description), and leads to the account's own timeline.
 */
export function AccountRow({ account, today }: AccountRowProps) {
  const estimated = balanceIsEstimated(account);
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
          <span id={nameId} className="truncate font-medium">
            {account.name}
          </span>
          <span className="flex shrink-0 flex-col items-end">
            {account.balances.map((balance) => (
              <Amount key={balance.currency} value={balance} estimated={estimated} size="lg" />
            ))}
          </span>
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
    </li>
  );
}
