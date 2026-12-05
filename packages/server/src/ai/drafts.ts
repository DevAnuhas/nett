/**
 * The preview (docs/ai.md §5.5): the exact drafts Confirm writes, built by code from a checked
 * reading of the model's answer (validate.ts), never by the model. Every amount is a Money in the
 * payment's currency, and the drafts add up to the cent: total = the owner's share + every share,
 * and each person's balance change is what the drafts do to them. Pure.
 *
 * Order: new people, the payment, repayments and cash entries in share order, then each person's
 * balance change. A remembered split (memory proposals, memory-proposals.ts) builds the same drafts.
 */
import { allocate } from '@nett/core/money.ts';
import type { Currency, Minor, Money } from '@nett/core/types.ts';
import type {
  NewPersonDraft,
  PaymentShare,
  ProposalDraft,
  ProposalPerson,
  RememberOffer,
  ShareRelation,
} from '../contracts-ai.ts';
import { MAX_SPLIT_PEOPLE, MAX_SPLIT_WEIGHT } from './memory-split.ts';
import type { SplitMethod } from './explain-schema.ts';

/** How one share was paid back: by an incoming payment in the window, or in cash. */
export type Settlement =
  | { kind: 'transfer'; transactionId: string; date: string; description: string }
  | { kind: 'cash'; date: string };

export interface ReadShare {
  person: ProposalPerson;
  amountMinor: Minor;
  relation: ShareRelation;
  settlement: Settlement | null;
}

/** A reading every check in validate.ts has passed. */
export interface Reading {
  currency: Currency;
  payment: { transactionId: string; date: string; description: string; totalMinor: Minor };
  /** The category the owner's share and every gift share go to; null when nothing goes there. */
  category: { id: string; name: string } | null;
  myMinor: Minor;
  shares: ReadShare[];
  newPeople: NewPersonDraft[];
  /** The cash place cash settlements move on (only read when a share is settled in cash). */
  cash: { accountId: string; name: string } | null;
}

/** A person's identity within one proposal: their place id, or their new-person key. */
export function personKey(person: ProposalPerson): string {
  return person.kind === 'existing' ? person.personId : person.key;
}

function money(minor: Minor, currency: Currency): Money {
  return { minor: minor === 0 ? 0 : minor, currency };
}

/** What goes to the category: the owner's own share plus every gift. */
export function categoryMinor(reading: Pick<Reading, 'myMinor' | 'shares'>): Minor {
  let sum = reading.myMinor;
  for (const share of reading.shares) if (share.relation === 'gift') sum += share.amountMinor;
  return sum;
}

function sumOf(amounts: readonly Minor[]): Minor {
  let sum = 0;
  for (const amount of amounts) sum += amount;
  return sum;
}

function balanceChanges(reading: Reading): { person: ProposalPerson; change: Minor }[] {
  const order: string[] = [];
  const changes = new Map<string, { person: ProposalPerson; change: Minor }>();
  const add = (person: ProposalPerson, delta: Minor): void => {
    const key = personKey(person);
    const entry = changes.get(key);
    if (entry === undefined) {
      order.push(key);
      changes.set(key, { person, change: delta });
    } else {
      entry.change += delta;
    }
  };
  for (const share of reading.shares) {
    if (share.relation === 'gift') continue;
    add(share.person, share.amountMinor);
    if (share.settlement !== null) add(share.person, -share.amountMinor);
  }
  return order.flatMap((key) => {
    const entry = changes.get(key);
    return entry === undefined ? [] : [entry];
  });
}

/** The drafts the preview shows and Confirm writes. */
export function buildDrafts(reading: Reading): ProposalDraft[] {
  const { currency } = reading;
  const category = categoryMinor(reading);
  const shares: PaymentShare[] = reading.shares.map((s) => ({
    person: s.person,
    amount: money(s.amountMinor, currency),
    relation: s.relation,
  }));
  const drafts: ProposalDraft[] = [
    ...reading.newPeople,
    {
      kind: 'payment',
      transactionId: reading.payment.transactionId,
      date: reading.payment.date,
      description: reading.payment.description,
      total: money(reading.payment.totalMinor, currency),
      myShare:
        reading.category === null || category === 0
          ? null
          : {
              categoryId: reading.category.id,
              categoryName: reading.category.name,
              amount: money(reading.myMinor, currency),
            },
      shares,
    },
  ];
  for (const share of reading.shares) {
    const s = share.settlement;
    if (s?.kind === 'transfer') {
      drafts.push({
        kind: 'repayment',
        transactionId: s.transactionId,
        date: s.date,
        description: s.description,
        person: share.person,
        amount: money(share.amountMinor, currency),
      });
    }
  }
  for (const share of reading.shares) {
    const s = share.settlement;
    if (s?.kind === 'cash') {
      if (reading.cash === null) throw new Error('a cash settlement without a cash place');
      drafts.push({
        kind: 'cash',
        date: s.date,
        person: share.person,
        amount: money(share.amountMinor, currency),
        direction: 'they_paid_me',
        accountId: reading.cash.accountId,
        accountName: reading.cash.name,
      });
    }
  }
  for (const { person, change } of balanceChanges(reading)) {
    drafts.push({ kind: 'person_balance', person, change: money(change, currency) });
  }
  return drafts;
}

function gcd(a: number, b: number): number {
  let x = a;
  let y = b;
  while (y !== 0) [x, y] = [y, x % y];
  return x;
}

/** Weights for the next bill, or null when these amounts can't be one (docs/ai.md §5.5, §7). */
export function splitWeights(
  method: SplitMethod,
  parts: { myMinor: Minor; shares: readonly Minor[] },
): { myWeight: number; weights: number[] } | null {
  const amounts = [parts.myMinor, ...parts.shares];
  const total = sumOf(amounts);
  if (parts.shares.length === 0 || parts.shares.length > MAX_SPLIT_PEOPLE || total <= 0) return null;
  if (parts.shares.some((a) => a <= 0)) return null;
  if (method === 'equal') {
    const weights = amounts.map((a) => (a > 0 ? 1 : 0));
    const fair = allocate(total, weights);
    if (fair.some((a, i) => a !== amounts[i])) return null;
    const [myWeight = 0, ...rest] = weights;
    return { myWeight, weights: rest };
  }
  if (method === 'same_proportions') {
    let divisor = 0;
    for (const a of amounts) divisor = gcd(divisor, a);
    const weights = amounts.map((a) => a / divisor);
    if (weights.some((w) => !Number.isSafeInteger(w) || w > MAX_SPLIT_WEIGHT)) return null;
    const [myWeight = 0, ...rest] = weights;
    return { myWeight, weights: rest };
  }
  return null;
}

/**
 * "Remember this for next time?" from the model's offer, rebuilt by code: the payment's own merchant
 * identity (never the model's text), people from the drafts, and a split only when it is a weight
 * split of exactly these amounts (gifts count as the owner's). A fixed-amount split, or one with no
 * merchant or category, is a plain fact (context only).
 */
export function buildRememberOffer(
  offer: { fact: string; aboutMerchant: boolean; people: readonly ProposalPerson[]; method: SplitMethod },
  reading: Reading,
  merchant: { key: string; label: string } | null,
): RememberOffer {
  const owed = reading.shares.filter((s) => s.relation !== 'gift');
  const identity = offer.aboutMerchant ? merchant : null;
  const weights =
    identity === null || reading.category === null
      ? null
      : splitWeights(offer.method, {
          myMinor: categoryMinor(reading),
          shares: owed.map((s) => s.amountMinor),
        });
  return {
    fact: offer.fact,
    merchant: identity,
    people: [...offer.people],
    split:
      weights === null || reading.category === null
        ? null
        : {
            category: { id: reading.category.id, name: reading.category.name },
            myWeight: weights.myWeight,
            shares: owed.map((s, i) => ({ person: s.person, weight: weights.weights[i] ?? 0 })),
          },
  };
}
