/** Double-entry check for the detail sheet: each currency's lines must sum to zero. Pure. */
import { formatMoney } from '@nett/core/money.ts';
import type { Money } from '@nett/core/types.ts';
import type { LineView } from '@nett/server/contracts.ts';

export interface Balance {
  balanced: boolean;
  /** Per-currency sums; all zero when balanced. */
  totals: Money[];
}

export function lineBalance(lines: readonly LineView[]): Balance {
  const sums = new Map<string, number>();
  for (const line of lines) {
    const { currency, minor } = line.amount;
    sums.set(currency, (sums.get(currency) ?? 0) + minor);
  }
  const totals = [...sums.entries()].map(([currency, minor]) => ({ currency, minor }));
  return { balanced: totals.every((t) => t.minor === 0), totals };
}

/** 'Balanced: Rs 0.00' or 'Off by Rs 25.00' (should never happen: the database refuses it). */
export function balanceLabel(balance: Balance): string {
  if (balance.balanced) {
    return balance.totals.length > 1 ? 'Balanced in every currency' : 'Balanced to the cent';
  }
  const off = balance.totals.filter((t) => t.minor !== 0).map((t) => formatMoney(t));
  return `Off by ${off.join(', ')}`;
}
