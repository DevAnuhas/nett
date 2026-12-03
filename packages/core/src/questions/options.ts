/** Question options: best guess first, 2–4 choices plus 'other' (ARCHITECTURE.md §6.1). */
import { exponent } from '../money.ts';
import { dateInZone, daysBetween } from '../ledger/dates.ts';
import type { Money, OptionAction, QuestionKind, QuestionOption } from '../types.ts';

export interface Choice {
  label: string;
  hint?: string;
  action: OptionAction;
  /** Overrides the default (true for categorize/person/split/transfer/income). */
  rulable?: boolean;
}

export const MAX_CHOICES = 4;
const IDS = ['a', 'b', 'c', 'd'] as const;
const RULABLE_TYPES: ReadonlySet<OptionAction['type']> = new Set([
  'categorize',
  'person',
  'split',
  'transfer',
  'income',
]);

export const OTHER_OPTION: QuestionOption = {
  id: 'other',
  label: 'Something else',
  action: { type: 'something_else' },
  rulable: false,
};

export function isRulableAction(action: OptionAction): boolean {
  return RULABLE_TYPES.has(action.type);
}

function choiceKey(action: OptionAction): string {
  return JSON.stringify(action, (_key, value: unknown) =>
    Array.isArray(value) ? value.map((v) => JSON.stringify(v)).toSorted() : value,
  );
}

/**
 * Up to four distinct choices (first = best guess), ids 'a'..'d', then 'other'. Duplicate actions
 * keep their first (best-ranked) occurrence. Throws when there is no choice at all.
 */
export function buildOptions(choices: readonly Choice[]): {
  options: QuestionOption[];
  bestOptionId: string;
} {
  const seen = new Set<string>();
  const picked: Choice[] = [];
  for (const c of choices) {
    const key = choiceKey(c.action);
    if (c.action.type === 'something_else' || seen.has(key)) continue;
    seen.add(key);
    picked.push(c);
    if (picked.length === MAX_CHOICES) break;
  }
  if (picked.length === 0) throw new RangeError('a question needs at least one choice');
  const options = picked.map((c, i): QuestionOption => {
    const option: QuestionOption = {
      id: IDS[i] ?? `x${i}`,
      label: c.label,
      action: c.action,
      rulable: c.rulable ?? isRulableAction(c.action),
    };
    if (c.hint !== undefined) option.hint = c.hint;
    return option;
  });
  return { options: [...options, OTHER_OPTION], bestOptionId: options[0]?.id ?? 'a' };
}

/** Kinds that always push instantly: something does not add up. */
export const URGENT_KINDS: ReadonlySet<QuestionKind> = new Set([
  'cancel_ambiguous',
  'never_posted',
  'amount_mismatch',
  'route_account',
]);

/** Urgent = an urgent kind, or |amount| >= the profile threshold (major units) in that currency. */
export function isUrgent(
  kind: QuestionKind,
  amount: Money | null | undefined,
  thresholdMajor: number,
): boolean {
  if (URGENT_KINDS.has(kind)) return true;
  if (!amount || !Number.isSafeInteger(thresholdMajor) || thresholdMajor < 0) return false;
  const threshold = BigInt(thresholdMajor) * 10n ** BigInt(exponent(amount.currency));
  return BigInt(Math.abs(amount.minor)) >= threshold;
}

/** Payments more than this many days before a statement import are history (contracts-5 §A). */
export const IMPORT_PUSH_DAYS = 14;

/**
 * Whether a question a statement import raises about a payment on `purchaseDate` may send an
 * instant push: not when the payment is history (more than 14 days before the import's day in the
 * owner's zone). Those wait in the queue and the digest. SMS questions are not affected.
 */
export function importMayPush(purchaseDate: string, importedAt: Date | string, timeZone: string): boolean {
  return daysBetween(purchaseDate, dateInZone(importedAt, timeZone)) <= IMPORT_PUSH_DAYS;
}

/** Dedupe key for a question about a transaction ('new' until the transaction id is known). */
export function txnDedupeKey(transactionId: string | null, kind: QuestionKind): string {
  return `txn:${transactionId ?? 'new'}:${kind}`;
}

/** Replaces the 'txn:new:' placeholder once the subject transaction has been written. */
export function withTransactionId(dedupeKey: string, transactionId: string): string {
  return dedupeKey.startsWith('txn:new:')
    ? `txn:${transactionId}:${dedupeKey.slice('txn:new:'.length)}`
    : dedupeKey;
}
