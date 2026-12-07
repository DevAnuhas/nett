/** Rule matching and specificity order (ARCHITECTURE.md §6.3). */
import type { Minor, Rule, RuleAction } from '../types.ts';
import { stripVolatile, textKey } from './text.ts';

/** What a rule or template is matched against: one money-out or money-in line. */
export interface ClassifySubject {
  /** The money place (bank/card/cash/wallet), if known. */
  accountId: string | null;
  /** debit = money out of the place, credit = money in. */
  direction: 'debit' | 'credit';
  /** Absolute amount in minor units. */
  amountMinor: Minor;
  /** Normalised merchant key, when the source names a merchant. */
  merchant: string | null;
  /** Description as printed (statement row, SMS reference, manual text). */
  description: string;
}

export interface SharedBillTemplate {
  id: string;
  name: string;
  /** Normalised upper-case; matched as 'contains' on the merchant or the description. */
  matchPattern: string;
  accountId: string | null;
  myCategoryId: string;
  myWeight: number;
  shares: { personId: string; weight: number }[];
  active: boolean;
  authoredByOwner?: boolean;
}

function containsTokens(haystack: string, needle: string): boolean {
  return needle.length > 0 && ` ${haystack} `.includes(` ${needle} `);
}

function opMatches(op: Rule['matchOp'], value: string, pattern: string): boolean {
  if (pattern.length === 0) return false;
  if (op === 'equals') return value === pattern;
  if (op === 'starts_with') return value.startsWith(pattern);
  return containsTokens(value, pattern);
}

/**
 * True when the rule applies to the subject. Compares on text keys; descriptions also without
 * volatile parts. A transfer rule never applies on the place it transfers to.
 */
export function ruleMatches(rule: Rule, subject: ClassifySubject): boolean {
  if (!rule.active) return false;
  // A transfer to the place the money is already on is no transfer: never file it so.
  if (rule.action.type === 'transfer' && rule.action.toAccountId === subject.accountId) return false;
  if (rule.accountId !== null && rule.accountId !== subject.accountId) return false;
  if (rule.direction !== 'any' && rule.direction !== subject.direction) return false;
  if (rule.amountMinMinor !== null && subject.amountMinor < rule.amountMinMinor) return false;
  if (rule.amountMaxMinor !== null && subject.amountMinor > rule.amountMaxMinor) return false;
  const pattern = textKey(rule.pattern);
  if (rule.matchField === 'merchant') {
    return subject.merchant !== null && opMatches(rule.matchOp, textKey(subject.merchant), pattern);
  }
  return (
    opMatches(rule.matchOp, textKey(subject.description), pattern) ||
    opMatches(rule.matchOp, stripVolatile(subject.description), pattern)
  );
}

/** Each money place's currency, by place id (the ledger keeps their lines in it). */
export type PlaceCurrencies = ReadonlyMap<string, string>;

/**
 * Whether an action can file this subject: a transfer never moves a payment into a place that holds
 * another currency (the same amount would land in the wrong currency, which the ledger refuses).
 * Merchant rules and merchant history are not scoped to a place, so the same merchant on a dollar
 * account must stay a question rather than fail the import. Every other action fits; so does a
 * place whose currency is not known here.
 */
export function actionFits(
  action: RuleAction,
  subject: ClassifySubject,
  currencies: PlaceCurrencies,
): boolean {
  if (action.type !== 'transfer' || subject.accountId === null) return true;
  const from = currencies.get(subject.accountId);
  const to = currencies.get(action.toAccountId);
  return from === undefined || to === undefined || from === to;
}

const OP_RANK: Record<Rule['matchOp'], number> = { equals: 0, starts_with: 1, contains: 2 };

/**
 * Most specific first: place-scoped before global, equals before starts_with before contains,
 * longer pattern first, newest first; id breaks remaining ties so the order is total.
 */
export function compareRules(a: Rule, b: Rule): number {
  const scope = Number(a.accountId === null) - Number(b.accountId === null);
  if (scope !== 0) return scope;
  const op = OP_RANK[a.matchOp] - OP_RANK[b.matchOp];
  if (op !== 0) return op;
  const len = textKey(b.pattern).length - textKey(a.pattern).length;
  if (len !== 0) return len;
  if (a.createdAt !== b.createdAt) return a.createdAt > b.createdAt ? -1 : 1;
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

/** Shared-bill templates apply to money out whose merchant or description contains the pattern. */
export function templateMatches(template: SharedBillTemplate, subject: ClassifySubject): boolean {
  if (!template.active || subject.direction !== 'debit') return false;
  if (template.accountId !== null && template.accountId !== subject.accountId) return false;
  const pattern = textKey(template.matchPattern);
  return (
    (subject.merchant !== null && containsTokens(textKey(subject.merchant), pattern)) ||
    containsTokens(textKey(subject.description), pattern)
  );
}

/** Canonical key of an action, for comparing classifications (split shares are order-free). */
export function actionKey(action: RuleAction): string {
  if (action.type === 'split') {
    const shares = action.shares
      .map((s) => `${s.personId}:${s.weight}`)
      .toSorted()
      .join(',');
    return `split:${action.categoryId}:${action.myWeight}:${shares}`;
  }
  switch (action.type) {
    case 'categorize': {
      return `categorize:${action.categoryId}`;
    }
    case 'person': {
      return `person:${action.personId}`;
    }
    case 'transfer': {
      return `transfer:${action.toAccountId}`;
    }
    case 'income': {
      return `income:${action.incomeAccountId}`;
    }
    case 'tag': {
      return `tag:${action.projectId}`;
    }
    default: {
      return 'unknown';
    }
  }
}

/** Merchant history needs this many most-recent classifications, all agreeing. */
export const HISTORY_AGREEMENT = 3;

/** The agreed action when the last three classifications (most recent first) are identical. */
export function historyAgreement(recent: readonly RuleAction[]): RuleAction | null {
  const last = recent.slice(0, HISTORY_AGREEMENT);
  const [first] = last;
  if (!first || last.length < HISTORY_AGREEMENT) return null;
  const key = actionKey(first);
  return last.every((a) => actionKey(a) === key) ? first : null;
}
