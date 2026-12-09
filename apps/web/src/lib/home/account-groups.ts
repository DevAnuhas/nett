/**
 * Home's accounts in two explicit groups by kind: Everyday money and Savings &
 * investments, each with a quiet total. Pure.
 */
import type { AccountKind, Money } from '@nett/core/types.ts';
import type { AccountSummary } from '@nett/server/contracts.ts';

export type AccountGroupKey = 'everyday' | 'savings';

export interface AccountGroup {
  key: AccountGroupKey;
  title: string;
  accounts: AccountSummary[];
  /** Per currency, in currency order. Cards count as what they owe (their balance is negative). */
  totals: Money[];
  /** Places left out of the total because their balance is not known (no statement yet). */
  leftOut: number;
}

const GROUPS: readonly { key: AccountGroupKey; title: string; kinds: ReadonlySet<AccountKind> }[] = [
  { key: 'everyday', title: 'Everyday', kinds: new Set(['bank', 'credit_card', 'cash', 'wallet']) },
  { key: 'savings', title: 'Savings & investments', kinds: new Set(['investment']) },
];

function known(a: AccountSummary): boolean {
  return a.verification === null || a.verification.balanceKnown;
}

function sumByCurrency(amounts: readonly Money[]): Money[] {
  const totals = new Map<string, number>();
  for (const m of amounts) totals.set(m.currency, (totals.get(m.currency) ?? 0) + m.minor);
  return [...totals]
    .map(([currency, minor]) => ({ minor, currency }))
    .toSorted((a, b) => a.currency.localeCompare(b.currency));
}

/**
 * `shown` gives the figure a row displays (an investment shows its valued figure, not its ledger
 * cost); the total adds up exactly what the rows show. Empty groups are left out.
 */
export function groupAccounts(
  accounts: readonly AccountSummary[],
  shown: (account: AccountSummary) => readonly Money[] = (a) => a.balances,
): AccountGroup[] {
  return GROUPS.flatMap((group) => {
    const members = accounts.filter((a) => group.kinds.has(a.kind));
    if (members.length === 0) return [];
    const counted = members.filter((a) => known(a));
    return [
      {
        key: group.key,
        title: group.title,
        accounts: members,
        totals: sumByCurrency(counted.flatMap((a) => shown(a))),
        leftOut: members.length - counted.length,
      },
    ];
  });
}

/**
 * What a group's total leaves out, said under the total (owner, 9 Dec 2026, N6: no footnote, and
 * the iPhone app's words): "1 account not counted", "2 accounts not counted". Null when every
 * place is counted.
 */
export function notCountedText(leftOut: number): string | null {
  if (leftOut <= 0) return null;
  return leftOut === 1 ? '1 account not counted' : `${leftOut} accounts not counted`;
}

/** The account as a row shows it: its balances replaced by `shown` when given. */
export function asShown(account: AccountSummary, shown: readonly Money[] | undefined): AccountSummary {
  return shown === undefined ? account : { ...account, balances: [...shown] };
}
