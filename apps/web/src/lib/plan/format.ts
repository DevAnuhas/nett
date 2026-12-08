/** Plan wording and percent maths. Basis points in, exact text out; never floats. Pure. */
import { formatMoney } from '@nett/core/money.ts';
import type { PlanView } from '@nett/server/contracts.ts';

/** 2000 -> '20%', 2550 -> '25.5%', 1234 -> '12.34%'. */
export function formatBps(bps: number): string {
  const whole = Math.trunc(bps / 100);
  const rest = Math.abs(bps % 100);
  if (rest === 0) return `${whole}%`;
  const decimals = rest % 10 === 0 ? String(rest / 10) : String(rest).padStart(2, '0');
  return `${whole}.${decimals}%`;
}

/** '20' or '25.5' or '12.34' -> basis points; null when it is not a percent from 0 to 100. */
export function parsePercent(text: string): number | null {
  const match = /^(?<whole>\d{1,3})(?:\.(?<frac>\d{1,2}))?$/u.exec(text.trim().replace(/%$/u, '').trim());
  if (match?.groups === undefined) return null;
  const whole = Number(match.groups.whole);
  const frac = (match.groups.frac ?? '').padEnd(2, '0');
  const bps = whole * 100 + Number(frac);
  return bps > 10_000 ? null : bps;
}

export function savingsSentence(
  savings: PlanView['savings'],
  names: ReadonlyMap<string, string>,
  currency = 'LKR',
): string {
  if (savings.mode === 'none') return 'No savings are moved automatically on payday.';
  const amount =
    savings.mode === 'percent'
      ? `${formatBps(savings.value)} of each payday`
      : `${formatMoney({ minor: savings.value, currency })} each payday`;
  const from = savings.fromAccountId === null ? null : (names.get(savings.fromAccountId) ?? null);
  const to = savings.toAccountId === null ? null : (names.get(savings.toAccountId) ?? null);
  if (from === null || to === null) return `${amount}, once you choose the accounts.`;
  return `${amount}, from ${from} to ${to}.`;
}

/** 1 -> '1st', 22 -> '22nd', 13 -> '13th'. */
export function ordinal(day: number): string {
  if (day % 100 >= 11 && day % 100 <= 13) return `${day}th`;
  return `${day}${['th', 'st', 'nd', 'rd'][day % 10] ?? 'th'}`;
}

/** 15000 -> '15', 2500 -> '2.5', 1250 -> '1.25'. Integer maths, no floats. */
export function formatMilli(milli: number): string {
  const whole = Math.trunc(milli / 1000);
  const frac = String(Math.abs(milli % 1000))
    .padStart(3, '0')
    .replace(/0+$/u, '');
  return frac === '' ? String(whole) : `${whole}.${frac}`;
}

/** 'Rs 250,000.00, around the 25th, from SAMPLE EMPLOYER' / 'Amount varies'. */
export function incomeLine(income: PlanView['incomeProfiles'][number]): string {
  const amount = income.expected === null ? 'Amount varies' : formatMoney(income.expected);
  const day = income.expectedDay === null ? '' : `, around the ${ordinal(income.expectedDay)}`;
  const payer = income.payerPattern === null ? '' : `, from ${income.payerPattern}`;
  return `${amount}${day}${payer}`;
}

/** 0-100 for a progress bar, from basis points. */
export function progressFill(bps: number): number {
  return Math.min(100, Math.max(0, Math.floor(bps / 100)));
}
