/**
 * Transaction drafts for every ledger event in ARCHITECTURE.md §3.3. Pure: builders return a
 * balanced TxnDraft (lines sum to zero per currency) and never touch IO. The server resolves
 * PlaceRefs and writes them; the database checks the balance again at commit.
 *
 * Sign convention: line amount + = into the place (debit), - = out of the place (credit).
 */
import { allocate, convertMinor, isCurrency } from '../money.ts';
import type { Currency, LineDraft, Minor, Money, PlaceRef, RatePpm, TxnDraft, TxnKind } from '../types.ts';

export class LedgerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LedgerError';
  }
}

/** Everything about a draft except its kind and lines, which the builder decides. */
export type DraftMeta = Omit<TxnDraft, 'kind' | 'lines' | 'confidence'> & { confidence?: number };

/** The money side of an event: a bank/card/cash/wallet place, optionally cleared by a statement row. */
export interface MoneyLeg {
  place: PlaceRef;
  statementRowSeq?: number;
  memo?: string;
}

/** The non-money side: where the money went or came from. */
export type Counter =
  | { kind: 'place'; place: PlaceRef; memo?: string }
  | {
      kind: 'split';
      category: PlaceRef;
      myWeight: number;
      shares: readonly { place: PlaceRef; weight: number }[];
    }
  | { kind: 'weighted'; places: readonly { place: PlaceRef; weight: number }[] };

const role = (r: Extract<PlaceRef, { by: 'role' }>['role']): PlaceRef => ({ by: 'role', role: r });

function assertPositive(amount: Minor, what: string): void {
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new LedgerError(`${what} must be a positive safe integer, got ${amount}`);
  }
}

function assertCurrency(currency: Currency): void {
  if (!isCurrency(currency)) throw new LedgerError(`invalid currency: ${currency}`);
}

/** Sum of line amounts per currency. */
export function sumsByCurrency(
  lines: readonly { amount: Minor; currency: Currency }[],
): Map<Currency, Minor> {
  const sums = new Map<Currency, Minor>();
  for (const l of lines) {
    const next = (sums.get(l.currency) ?? 0) + l.amount;
    if (!Number.isSafeInteger(next)) throw new LedgerError(`sum overflow in ${l.currency}`);
    sums.set(l.currency, next);
  }
  return sums;
}

/**
 * The double-entry invariant: at least two lines, every amount a non-zero safe integer, and the
 * lines sum to zero in each currency. Throws LedgerError naming the first violation.
 */
export function assertBalanced(draft: { lines: readonly LineDraft[] }): void {
  if (draft.lines.length < 2) {
    throw new LedgerError(`a transaction needs at least 2 lines, got ${draft.lines.length}`);
  }
  for (const l of draft.lines) {
    assertCurrency(l.currency);
    if (!Number.isSafeInteger(l.amount)) {
      throw new LedgerError(`line amount is not a safe integer: ${l.amount}`);
    }
    if (l.amount === 0) throw new LedgerError('line amount must not be zero');
  }
  for (const [currency, sum] of sumsByCurrency(draft.lines)) {
    if (sum !== 0) throw new LedgerError(`lines do not balance in ${currency}: off by ${sum}`);
  }
}

function safeAllocate(total: Minor, weights: readonly number[]): Minor[] {
  try {
    return allocate(total, weights);
  } catch (error) {
    throw new LedgerError(`invalid split: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * Lines for the non-money side carrying `total` (signed, the opposite of the money leg).
 * Splits use `allocate` (largest remainder, owner first); zero shares are dropped.
 */
export function counterLines(counter: Counter, total: Minor, currency: Currency): LineDraft[] {
  if (!Number.isSafeInteger(total) || total === 0) {
    throw new LedgerError(`counter total must be non-zero: ${total}`);
  }
  if (counter.kind === 'place') {
    const line: LineDraft = { place: counter.place, amount: total, currency };
    if (counter.memo !== undefined) line.memo = counter.memo;
    return [line];
  }
  const targets =
    counter.kind === 'split'
      ? [{ place: counter.category, weight: counter.myWeight }, ...counter.shares]
      : [...counter.places];
  const parts = safeAllocate(
    total,
    targets.map((t) => t.weight),
  );
  const lines: LineDraft[] = [];
  for (const [i, t] of targets.entries()) {
    const amount = parts[i] ?? 0;
    if (amount !== 0) lines.push({ place: t.place, amount, currency });
  }
  return lines;
}

function legLine(leg: MoneyLeg, amount: Minor, currency: Currency): LineDraft {
  return {
    place: leg.place,
    amount,
    currency,
    ...(leg.memo === undefined ? {} : { memo: leg.memo }),
    ...(leg.statementRowSeq === undefined ? {} : { statementRowSeq: leg.statementRowSeq }),
  };
}

function finish(meta: DraftMeta, kind: TxnKind, lines: LineDraft[]): TxnDraft {
  const draft: TxnDraft = { ...meta, kind, confidence: meta.confidence ?? 100, lines };
  assertBalanced(draft);
  return draft;
}

function samePlace(a: PlaceRef, b: PlaceRef): boolean {
  if (a.by === 'id' && b.by === 'id') return a.accountId === b.accountId;
  if (a.by === 'role' && b.by === 'role') return a.role === b.role;
  return false;
}

/**
 * The general shape: `signedAmount` on the money leg (- out, + in) and the opposite on the counter.
 * Every named builder below is this with a fixed counter and kind.
 */
export function movement(input: {
  meta: DraftMeta;
  kind: TxnKind;
  leg: MoneyLeg;
  signedAmount: Minor;
  currency: Currency;
  counter: Counter;
}): TxnDraft {
  assertCurrency(input.currency);
  const lines = [
    legLine(input.leg, input.signedAmount, input.currency),
    ...counterLines(input.counter, -input.signedAmount, input.currency),
  ];
  return finish(input.meta, input.kind, lines);
}

interface OutInput {
  meta: DraftMeta;
  from: MoneyLeg;
  amount: Minor; // positive
  currency: Currency;
  counter: Counter;
}

/** Money out to a category (or a split: then kind shared_bill). */
export function purchase(input: OutInput): TxnDraft {
  assertPositive(input.amount, 'purchase amount');
  return movement({
    meta: input.meta,
    kind: input.counter.kind === 'split' ? 'shared_bill' : 'purchase',
    leg: input.from,
    signedAmount: -input.amount,
    currency: input.currency,
    counter: input.counter,
  });
}

/** Foreign-currency purchase estimate: lines in the account currency, original amount kept. */
export function fxPurchaseEstimate(input: {
  meta: DraftMeta;
  from: MoneyLeg;
  original: Money;
  ratePpm: RatePpm;
  accountCurrency: Currency;
  counter: Counter;
}): TxnDraft {
  assertPositive(input.original.minor, 'original amount');
  const converted = convertMinor(
    input.original.minor,
    input.ratePpm,
    input.original.currency,
    input.accountCurrency,
  );
  const draft = purchase({
    meta: { ...input.meta, original: input.original, fxRatePpm: input.ratePpm },
    from: input.from,
    amount: Math.max(converted, 1), // a tiny foreign amount never rounds to a zero line
    currency: input.accountCurrency,
    counter: input.counter,
  });
  return draft;
}

/** Money in from an income source (salary, interest, other income). */
export function income(input: {
  meta: DraftMeta;
  to: MoneyLeg;
  source: PlaceRef;
  amount: Minor;
  currency: Currency;
}): TxnDraft {
  assertPositive(input.amount, 'income amount');
  return movement({
    meta: input.meta,
    kind: 'income',
    leg: input.to,
    signedAmount: input.amount,
    currency: input.currency,
    counter: { kind: 'place', place: input.source },
  });
}

/** One transaction between two own places. */
export function ownTransfer(input: {
  meta: DraftMeta;
  from: MoneyLeg;
  to: MoneyLeg;
  amount: Minor;
  currency: Currency;
}): TxnDraft {
  assertPositive(input.amount, 'transfer amount');
  if (samePlace(input.from.place, input.to.place)) throw new LedgerError('cannot transfer to the same place');
  return finish(input.meta, 'transfer', [
    legLine(input.from, -input.amount, input.currency),
    legLine(input.to, input.amount, input.currency),
  ]);
}

/** A fee in its own right (separate statement row): place -> Bank fees. */
export function feeCharge(input: {
  meta: DraftMeta;
  from: MoneyLeg;
  amount: Minor;
  currency: Currency;
}): TxnDraft {
  assertPositive(input.amount, 'fee amount');
  return movement({
    meta: input.meta,
    kind: 'fee',
    leg: input.from,
    signedAmount: -input.amount,
    currency: input.currency,
    counter: { kind: 'place', place: role('bank_fees') },
  });
}

/** ATM withdrawal; `feeMinor` > 0 when the bank folded its fee into the amount. */
export function atmWithdrawal(input: {
  meta: DraftMeta;
  from: MoneyLeg;
  amount: Minor;
  feeMinor: Minor;
  currency: Currency;
  cash?: PlaceRef;
}): TxnDraft {
  assertPositive(input.amount, 'withdrawal amount');
  if (!Number.isSafeInteger(input.feeMinor) || input.feeMinor < 0 || input.feeMinor >= input.amount) {
    throw new LedgerError(`ATM fee must be in [0, amount): ${input.feeMinor}`);
  }
  const cash = input.cash ?? role('cash_wallet');
  const lines: LineDraft[] = [
    legLine(input.from, -input.amount, input.currency),
    { place: cash, amount: input.amount - input.feeMinor, currency: input.currency },
  ];
  if (input.feeMinor > 0) {
    lines.push({ place: role('bank_fees'), amount: input.feeMinor, currency: input.currency });
  }
  return finish(input.meta, 'atm_withdrawal', lines);
}

/** Money deposited from the cash wallet into a bank place. */
export function cashDeposit(input: {
  meta: DraftMeta;
  to: MoneyLeg;
  amount: Minor;
  currency: Currency;
  cash?: PlaceRef;
}): TxnDraft {
  assertPositive(input.amount, 'deposit amount');
  return movement({
    meta: input.meta,
    kind: 'cash_deposit',
    leg: input.to,
    signedAmount: input.amount,
    currency: input.currency,
    counter: { kind: 'place', place: input.cash ?? role('cash_wallet') },
  });
}

/** Repayment between me and a person. */
export function settlement(input: {
  meta: DraftMeta;
  account: MoneyLeg;
  person: PlaceRef;
  amount: Minor;
  currency: Currency;
  direction: 'they_paid_me' | 'i_paid_them';
}): TxnDraft {
  assertPositive(input.amount, 'settlement amount');
  return movement({
    meta: input.meta,
    kind: 'settlement',
    leg: input.account,
    signedAmount: input.direction === 'they_paid_me' ? input.amount : -input.amount,
    currency: input.currency,
    counter: { kind: 'place', place: input.person },
  });
}

/** Money back for an earlier purchase, posted against the original's category (or its split). */
export function refund(input: {
  meta: DraftMeta;
  to: MoneyLeg;
  amount: Minor;
  currency: Currency;
  counter: Counter;
}): TxnDraft {
  assertPositive(input.amount, 'refund amount');
  return movement({
    meta: input.meta,
    kind: 'refund',
    leg: input.to,
    signedAmount: input.amount,
    currency: input.currency,
    counter: input.counter,
  });
}

/**
 * Pass-through via a payment wallet (PayPal): place -> wallet -> category, four lines, the wallet
 * nets to zero. `amount` is signed from the place's point of view (- purchase, + wallet refund).
 */
export function walletPassThrough(input: {
  meta: DraftMeta;
  from: MoneyLeg;
  wallet: PlaceRef;
  amount: Minor;
  currency: Currency;
  counter: Counter;
}): TxnDraft {
  if (!Number.isSafeInteger(input.amount) || input.amount === 0) {
    throw new LedgerError(`wallet amount must be non-zero: ${input.amount}`);
  }
  const kind: TxnKind = input.amount < 0 ? 'purchase' : 'refund';
  return finish(input.meta, kind, [
    legLine(input.from, input.amount, input.currency),
    { place: input.wallet, amount: -input.amount, currency: input.currency },
    { place: input.wallet, amount: input.amount, currency: input.currency },
    ...counterLines(input.counter, -input.amount, input.currency),
  ]);
}

/**
 * Cash count gap (expected - counted). Positive: Cash -> Cash, untracked. Negative: Other income ->
 * Cash ("Cash found"). Zero: no transaction.
 */
export function cashGap(input: {
  meta: Omit<DraftMeta, 'description'> & { description?: string };
  gapMinor: Minor;
  currency: Currency;
  cash?: PlaceRef;
}): TxnDraft | null {
  if (!Number.isSafeInteger(input.gapMinor)) {
    throw new LedgerError(`gap is not a safe integer: ${input.gapMinor}`);
  }
  if (input.gapMinor === 0) return null;
  const cash = input.cash ?? role('cash_wallet');
  const untracked = input.gapMinor > 0;
  const description = input.meta.description ?? (untracked ? 'Cash, untracked' : 'Cash found');
  return movement({
    meta: { ...input.meta, description },
    kind: 'cash_gap',
    leg: { place: cash },
    signedAmount: -input.gapMinor,
    currency: input.currency,
    counter: { kind: 'place', place: role(untracked ? 'cash_untracked' : 'other_income') },
  });
}

/** Opening balance of a place against Opening balances. Zero: no transaction. */
export function openingBalance(input: {
  meta: DraftMeta;
  place: MoneyLeg;
  amount: Minor;
  currency: Currency;
}): TxnDraft | null {
  if (!Number.isSafeInteger(input.amount)) {
    throw new LedgerError(`opening is not a safe integer: ${input.amount}`);
  }
  if (input.amount === 0) return null;
  return movement({
    meta: input.meta,
    kind: 'opening_balance',
    leg: input.place,
    signedAmount: input.amount,
    currency: input.currency,
    counter: { kind: 'place', place: role('opening_balances') },
  });
}

/** One-off asset sale: never income. */
export function assetSale(input: {
  meta: DraftMeta;
  to: MoneyLeg;
  amount: Minor;
  currency: Currency;
}): TxnDraft {
  assertPositive(input.amount, 'sale amount');
  return movement({
    meta: input.meta,
    kind: 'asset_sale',
    leg: input.to,
    signedAmount: input.amount,
    currency: input.currency,
    counter: { kind: 'place', place: role('asset_sales') },
  });
}

/** Banker's rounding of n / d for BigInt; d must be positive. */
function divHalfEven(n: bigint, d: bigint): bigint {
  const negative = n < 0n;
  const a = negative ? -n : n;
  const q = a / d;
  const r = a % d;
  const rounded = r * 2n > d || (r * 2n === d && q % 2n === 1n) ? q + 1n : q;
  return negative ? -rounded : rounded;
}

interface Indexed<T> {
  l: T;
  i: number;
}

/** New amounts for same-sign counter lines: an exact re-split by their current sizes. */
function resplit<T extends { amount: Minor }>(
  others: readonly Indexed<T>[],
  total: Minor,
): Map<number, Minor> {
  const parts = safeAllocate(
    total,
    others.map(({ l }) => Math.abs(l.amount)),
  );
  return new Map(others.map(({ i }, k) => [i, parts[k] ?? 0]));
}

/**
 * New amounts for mixed-sign counter lines: each scaled by newAmount / oldAmount (half-even), the
 * rounding residue on the largest line so the total is exact.
 */
function rescaleMixed<T extends { amount: Minor }>(
  others: readonly Indexed<T>[],
  ratio: { num: Minor; den: Minor },
  total: Minor,
): Map<number, Minor> {
  const num = BigInt(Math.abs(ratio.num));
  const den = BigInt(Math.abs(ratio.den));
  const out = new Map<number, Minor>();
  let assigned = 0;
  let [largest] = others;
  for (const o of others) {
    const scaled = Number(divHalfEven(BigInt(o.l.amount) * num, den));
    out.set(o.i, scaled);
    assigned += scaled;
    if (largest && Math.abs(o.l.amount) > Math.abs(largest.l.amount)) largest = o;
  }
  if (largest) out.set(largest.i, (out.get(largest.i) ?? 0) + (total - assigned));
  return out;
}

/**
 * Replaces the amount of `lines[index]` (e.g. an FX estimate by the statement amount) and moves the
 * other lines of the same currency so the transaction still balances. Same-sign counter lines are
 * re-split with `allocate` (exact proportions); mixed-sign lines (wallet pass-through) are scaled
 * proportionally with the rounding residue on the largest line. Other currencies are untouched.
 */
export function rescaleLines<T extends { amount: Minor; currency: Currency }>(
  lines: readonly T[],
  index: number,
  newAmount: Minor,
): T[] {
  const target = lines[index];
  if (!target) throw new LedgerError(`no line at index ${index}`);
  if (
    !Number.isSafeInteger(newAmount) ||
    newAmount === 0 ||
    Math.sign(newAmount) !== Math.sign(target.amount)
  ) {
    throw new LedgerError(`replacement ${newAmount} must keep the sign of ${target.amount}`);
  }
  const others = lines
    .map((l, i) => ({ l, i }))
    .filter(({ l, i }) => i !== index && l.currency === target.currency);
  if (others.length === 0) throw new LedgerError('nothing to balance against');
  const total = -newAmount;
  const sameSign = new Set(others.map(({ l }) => Math.sign(l.amount))).size === 1;
  const amounts = sameSign
    ? resplit(others, total)
    : rescaleMixed(others, { num: newAmount, den: target.amount }, total);
  amounts.set(index, newAmount);
  for (const { l, i } of others) {
    const amount = amounts.get(i) ?? 0;
    if (amount === 0 || Math.sign(amount) !== Math.sign(l.amount)) {
      throw new LedgerError('rescaling would zero or flip a line');
    }
  }
  return lines.map((l, i) => {
    const amount = amounts.get(i);
    return amount === undefined ? { ...l } : { ...l, amount };
  });
}

/** Stable key of a place reference ('id:<uuid>' or 'role:<system role>'). */
export function placeKey(place: PlaceRef): string {
  return place.by === 'id' ? `id:${place.accountId}` : `role:${place.role}`;
}

/** Running balances: place key -> currency -> minor. */
export type Balances = ReadonlyMap<string, ReadonlyMap<Currency, Minor>>;

/** Balances after posting a draft (returns a new map; the input is not modified). */
export function applyToBalances(balances: Balances, draft: { lines: readonly LineDraft[] }): Balances {
  const next = new Map<string, Map<Currency, Minor>>();
  for (const [k, v] of balances) next.set(k, new Map(v));
  for (const l of draft.lines) {
    const key = placeKey(l.place);
    const perCurrency = next.get(key) ?? new Map<Currency, Minor>();
    const value = (perCurrency.get(l.currency) ?? 0) + l.amount;
    if (!Number.isSafeInteger(value)) throw new LedgerError(`balance overflow on ${key}`);
    perCurrency.set(l.currency, value);
    next.set(key, perCurrency);
  }
  return next;
}
