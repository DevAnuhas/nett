/**
 * Reading a transaction's lines: which side is money (bank/card/cash/wallet/Unassigned payment),
 * which side is the classification, and what action that classification amounts to.
 */
import type { AccountKind, Minor, RuleAction, SystemRole } from '@nett/core/types.ts';

export interface TxnLine {
  accountId: string;
  kind: AccountKind;
  systemRole: SystemRole | null;
  amount: Minor;
}

const MONEY: ReadonlySet<AccountKind> = new Set(['bank', 'credit_card', 'cash', 'wallet', 'investment']);
/** Clearing places that stand for "unknown yet" (a question is open while a line sits there). */
export const OPEN_ROLES: ReadonlySet<SystemRole> = new Set(['uncategorised', 'unidentified']);
/** Lines that are never replaced when a transaction is reclassified. */
const FIXED_ROLES: ReadonlySet<SystemRole> = new Set([
  'unassigned_payment',
  'fx_clearing',
  'opening_balances',
]);

/** The money side: places money really sits in, plus Unassigned payment (a receipt's unknown payer). */
export function isMoneyLine(line: Pick<TxnLine, 'kind' | 'systemRole'>): boolean {
  return MONEY.has(line.kind) || line.systemRole === 'unassigned_payment';
}

export function isOpenLine(line: Pick<TxnLine, 'systemRole'>): boolean {
  return line.systemRole !== null && OPEN_ROLES.has(line.systemRole);
}

/**
 * Lines a new classification replaces: the open (uncategorised/unidentified) lines when there are
 * any, otherwise every classification line (never money, Unassigned payment, FX or opening lines).
 */
export function replaceableLines<T extends Pick<TxnLine, 'kind' | 'systemRole'>>(lines: readonly T[]): T[] {
  const open = lines.filter((l) => isOpenLine(l));
  if (open.length > 0) return open;
  return lines.filter((l) => !isMoneyLine(l) && !(l.systemRole !== null && FIXED_ROLES.has(l.systemRole)));
}

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) [x, y] = [y, x % y];
  return x;
}

/** What the classification side of a settled transaction amounts to, as a rule action (null if mixed/unknown). */
export function actionFromLines(lines: readonly TxnLine[]): RuleAction | null {
  const counter = lines.filter((l) => !isMoneyLine(l));
  if (counter.some((l) => isOpenLine(l))) return null;
  if (counter.length === 0) {
    const money = lines.filter((l) => MONEY.has(l.kind));
    const target = money.length === 2 ? money.find((l) => l.amount > 0) : undefined;
    return target ? { type: 'transfer', toAccountId: target.accountId } : null;
  }
  const [first] = counter;
  if (!first) return null;
  if (counter.length === 1) {
    if (first.kind === 'expense') return { type: 'categorize', categoryId: first.accountId };
    if (first.kind === 'person') return { type: 'person', personId: first.accountId };
    if (first.kind === 'income') return { type: 'income', incomeAccountId: first.accountId };
    return null;
  }
  const categories = counter.filter((l) => l.kind === 'expense');
  const people = counter.filter((l) => l.kind === 'person');
  const [category] = categories;
  if (categories.length !== 1 || !category || people.length + 1 !== counter.length) return null;
  let divisor = 0;
  for (const l of counter) divisor = gcd(divisor, l.amount);
  if (divisor === 0) return null;
  return {
    type: 'split',
    categoryId: category.accountId,
    myWeight: Math.abs(category.amount) / divisor,
    shares: people.map((p) => ({ personId: p.accountId, weight: Math.abs(p.amount) / divisor })),
  };
}
