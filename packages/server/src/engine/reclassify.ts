/**
 * Re-classifying the non-money side of a transaction (answers, rules, edits, undo). The money
 * side (bank/card/cash/wallet lines, Unassigned payment) never changes here; only the open
 * (Uncategorised / Unidentified) lines, or else every classification line, are replaced.
 */
import { counterLines } from '@nett/core/ledger/drafts.ts';
import type { Counter } from '@nett/core/ledger/drafts.ts';
import { counterFor, kindFor } from '@nett/core/reconcile/index.ts';
import type { ClassifyingAction, ClassifySubject } from '@nett/core/rules/index.ts';
import type {
  AccountKind,
  ClassifiedVia,
  PlaceRef,
  SystemRole,
  TxnKind,
  TxnSource,
  TxnState,
} from '@nett/core/types.ts';
import type { Actor, Ctx } from '../db.ts';
import { NettError } from '../errors.ts';
import { isMoneyLine, replaceableLines } from './lines.ts';
import { MONEY_KINDS } from './places.ts';
import type { Places } from './places.ts';
import { isUuid, toDate, toMinor } from './rows.ts';

export interface SnapshotLine {
  id: string;
  accountId: string;
  kind: AccountKind;
  systemRole: SystemRole | null;
  amount: number;
  currency: string;
  clearState: 'pending' | 'cleared' | 'opening' | null;
  statementBacked: boolean;
}

export interface TxnSnapshot {
  id: string;
  kind: TxnKind;
  source: TxnSource;
  state: TxnState;
  merchant: string | null;
  description: string;
  ruleId: string | null;
  projectId: string | null;
  purchaseDate: string;
  lines: SnapshotLine[];
}

/** Kinds that describe the money movement itself; a new category never changes them. */
const KEEP_KINDS: ReadonlySet<TxnKind> = new Set([
  'fee',
  'interest',
  'tax',
  'atm_withdrawal',
  'cash_deposit',
  'cash_gap',
  'opening_balance',
  'investment',
  'adjustment',
]);

export async function loadSnapshots(
  ctx: Ctx,
  places: Places,
  ids: readonly string[],
): Promise<Map<string, TxnSnapshot>> {
  const valid = [...new Set(ids)].filter((id) => isUuid(id));
  const out = new Map<string, TxnSnapshot>();
  if (valid.length === 0) return out;
  const txns = await ctx.tx<
    {
      id: string;
      kind: TxnKind;
      source: TxnSource;
      state: TxnState;
      merchant: string | null;
      description: string;
      rule_id: string | null;
      project_id: string | null;
      purchase_date: Date;
    }[]
  >`
    select id, kind, source, state, merchant, description, rule_id, project_id, purchase_date from nett.transactions where id = any(${valid}::uuid[])`;
  const lines = await ctx.tx<
    {
      id: string;
      transaction_id: string;
      account_id: string;
      amount_minor: unknown;
      currency: string;
      clear_state: SnapshotLine['clearState'];
      statement_row_id: string | null;
    }[]
  >`
    select id, transaction_id, account_id, amount_minor, currency, clear_state, statement_row_id
    from nett.ledger_lines where transaction_id = any(${valid}::uuid[]) order by position, id`;
  for (const t of txns) {
    out.set(t.id, {
      id: t.id,
      kind: t.kind,
      source: t.source,
      state: t.state,
      merchant: t.merchant,
      description: t.description,
      ruleId: t.rule_id,
      projectId: t.project_id,
      purchaseDate: toDate(t.purchase_date),
      lines: lines
        .filter((l) => l.transaction_id === t.id)
        .map((l) => {
          const place = places.get(l.account_id);
          return {
            id: l.id,
            accountId: l.account_id,
            kind: place.kind,
            systemRole: place.systemRole,
            amount: toMinor(l.amount_minor),
            currency: l.currency.trim(),
            clearState: l.clear_state,
            statementBacked: l.statement_row_id !== null,
          };
        }),
    });
  }
  return out;
}

/** A transaction the user can see, or not_found. */
export async function loadSnapshot(ctx: Ctx, places: Places, id: string): Promise<TxnSnapshot> {
  const snapshots = await loadSnapshots(ctx, places, [id]);
  const snap = snapshots.get(id);
  if (!snap) throw new NettError('not_found', 'transaction not found');
  return snap;
}

/** The money place (first money line) and the signed amount that moved through it. */
export function moneySide(txn: TxnSnapshot): { accountId: string | null; amount: number; currency: string } {
  const money = txn.lines.filter((l) => isMoneyLine(l));
  const [first] = money;
  const amount = money.reduce((s, l) => s + l.amount, 0);
  return {
    accountId: first?.accountId ?? null,
    amount: amount === 0 ? (first?.amount ?? 0) : amount,
    currency: first?.currency ?? 'LKR',
  };
}

/** What rules match a transaction against. */
export function subjectOf(txn: TxnSnapshot): ClassifySubject {
  const side = moneySide(txn);
  return {
    accountId: side.accountId,
    direction: side.amount < 0 ? 'debit' : 'credit',
    amountMinor: Math.abs(side.amount),
    merchant: txn.merchant,
    description: txn.description,
  };
}

/** Checks the action's places are the user's and of the right kind (not_found / invalid_input). */
export function validateAction(
  places: Places,
  action: ClassifyingAction,
  currency: string,
  keepArchivedSplitPeople = false,
): void {
  const expect = (id: string, kinds: readonly AccountKind[], what: string, allowArchived = false): void => {
    const place = places.get(id);
    if (!kinds.includes(place.kind) || (place.archived && !allowArchived)) {
      throw new NettError('invalid_input', `${place.name} is not ${what}`);
    }
    if (MONEY_KINDS.has(place.kind) && place.currency?.trim() !== currency) {
      throw new NettError('invalid_input', `${place.name} is in another currency`);
    }
  };
  switch (action.type) {
    case 'categorize': {
      expect(action.categoryId, ['expense'], 'a category');
      return;
    }
    case 'person': {
      expect(action.personId, ['person'], 'a person');
      return;
    }
    case 'split': {
      expect(action.categoryId, ['expense'], 'a category');
      for (const s of action.shares) expect(s.personId, ['person'], 'a person', keepArchivedSplitPeople);
      if (action.myWeight < 0 || action.shares.some((s) => s.weight <= 0) || action.shares.length === 0) {
        throw new NettError('invalid_input', 'split weights must be positive');
      }
      return;
    }
    case 'transfer': {
      expect(action.toAccountId, ['bank', 'credit_card', 'cash', 'wallet', 'investment'], 'a money place');
      return;
    }
    case 'income': {
      expect(action.incomeAccountId, ['income'], 'an income source');
      return;
    }
    default: {
      throw new NettError('invalid_input', 'unknown action');
    }
  }
}

function kindAfter(current: TxnKind, action: ClassifyingAction | null, debit: boolean): TxnKind {
  if (KEEP_KINDS.has(current)) return current;
  if (action === null) return debit ? 'purchase' : 'refund';
  if (current === 'refund' && (action.type === 'categorize' || action.type === 'split')) return 'refund';
  return kindFor(action, debit ? 'debit' : 'credit');
}

/**
 * Replaces the classification lines with `counter` (lines carrying the same total). Statement-backed
 * and money lines are never touched; the database re-checks the balance at commit.
 */
async function replaceCounter(
  ctx: Ctx,
  places: Places,
  txn: TxnSnapshot,
  opts: {
    counter: (total: number, currency: string) => Counter;
    /** The lines to replace (default: the classification side). */
    replace?: readonly SnapshotLine[];
  },
): Promise<number> {
  const replace = opts.replace ?? replaceableLines(txn.lines);
  if (replace.length === 0) throw new NettError('invalid_input', 'this transaction has nothing to classify');
  const currencies = new Set(replace.map((l) => l.currency));
  const [currency] = [...currencies];
  if (currencies.size !== 1 || currency === undefined) {
    throw new NettError('invalid_input', 'mixed currencies cannot be reclassified');
  }
  const total = replace.reduce((s, l) => s + l.amount, 0);
  if (total === 0) {
    throw new NettError('invalid_input', 'this transfer between your own places has nothing to classify');
  }
  const lines = counterLines(opts.counter(total, currency), total, currency);
  await ctx.tx`delete from nett.ledger_lines where id = any(${replace.map((l) => l.id)}::uuid[])`;
  const start = txn.lines.length;
  const rows = lines.map((l, i) => ({
    transaction_id: txn.id,
    account_id: places.resolve(l.place),
    amount_minor: l.amount,
    currency: l.currency,
    position: start + i,
  }));
  await ctx.tx`insert into nett.ledger_lines ${ctx.tx(rows)}`;
  return total;
}

/** Applies a classifying action to the transaction's non-money side. */
export async function reclassify(
  ctx: Ctx,
  places: Places,
  txn: TxnSnapshot,
  opts: {
    action: ClassifyingAction;
    ruleId: string | null;
    confidence: number;
    classifiedVia: ClassifiedVia;
    /** D-075 keeps the stored participants when reapplying a shared-bill template. */
    keepArchivedSplitPeople?: boolean;
  },
): Promise<void> {
  const { action } = opts;
  if (txn.state === 'void') throw new NettError('conflict', 'this transaction is void');
  const side = moneySide(txn);
  validateAction(places, action, side.currency, opts.keepArchivedSplitPeople);
  if (action.type === 'transfer' && action.toAccountId === side.accountId) {
    throw new NettError('invalid_input', 'cannot transfer to the same place');
  }
  const total = await replaceCounter(ctx, places, txn, { counter: () => counterFor(action) });
  await ctx.tx`
    update nett.transactions set kind = ${kindAfter(txn.kind, action, total > 0)}, rule_id = ${opts.ruleId},
      confidence = ${opts.confidence}, classified_via = ${opts.classifiedVia}
    where id = ${txn.id}`;
  if (opts.classifiedVia === 'answer' || opts.classifiedVia === 'edit') {
    await recordCategoryCorrection(ctx, txn.id, action);
  }
}

export async function recordCategoryCorrection(
  ctx: Ctx,
  transactionId: string,
  action: ClassifyingAction,
): Promise<void> {
  const categoryId = action.type === 'categorize' ? action.categoryId : null;
  await ctx.tx`
    update nett.ai_decisions d set corrected_at = ${ctx.now}
    where d.transaction_id = ${transactionId} and d.corrected_at is null
      and d.top_category_id is distinct from ${categoryId}::uuid
      and (d.outcome = 'auto_filed' or (d.outcome = 'asked' and exists (
        select 1 from nett.questions q where q.id = d.question_id and q.owner_id = d.owner_id
          and q.provenance = 'suggested' and exists (
            select 1 from jsonb_array_elements(q.options) as option(value)
            where option.value->>'id' = q.preselected_option_id
              and option.value->'action'->>'categoryId' = d.top_category_id::text
          )
      )))`;
}

/**
 * Files the non-money side with exact amounts per place: what a confirmed AI proposal writes
 * (docs/ai.md §5.5). The parts must carry the classification's whole amount; each becomes one line
 * of exactly its amount (allocate over weights that sum to the total is exact). The kind follows
 * `kindAction`, as an answer with that action would set it. Never a rule.
 */
export async function fileExactly(
  ctx: Ctx,
  places: Places,
  txn: TxnSnapshot,
  opts: { parts: readonly { placeId: string; amount: number }[]; kindAction: ClassifyingAction },
): Promise<void> {
  if (txn.state === 'void') throw new NettError('conflict', 'this transaction is void');
  const parts = opts.parts.filter((p) => p.amount !== 0);
  if (parts.some((p) => !Number.isSafeInteger(p.amount) || p.amount < 0)) {
    throw new NettError('invalid_input', 'every part must be a whole amount above zero');
  }
  const total = await replaceCounter(ctx, places, txn, {
    counter: (signed) => {
      if (sumAmounts(parts) !== Math.abs(signed)) {
        // Refused as a stale proposal (docs/ai.md §6): the payment changed since it was drafted.
        throw new NettError('conflict', 'The payment changed since this was worked out. Explain it again.', {
          refusal: 'stale',
        });
      }
      return {
        kind: 'weighted',
        places: parts.map((p) => ({
          place: { by: 'id', accountId: places.get(p.placeId).id },
          weight: p.amount,
        })),
      };
    },
  });
  await ctx.tx`
    update nett.transactions set kind = ${kindAfter(txn.kind, opts.kindAction, total > 0)}, rule_id = null,
      confidence = 100
    where id = ${txn.id}`;
}

function sumAmounts(lines: readonly { amount: number }[]): number {
  let sum = 0;
  for (const l of lines) sum += l.amount;
  return sum;
}

/** A classification line as stored for Undo: place, signed amount, currency. */
export interface StoredLine {
  accountId: string;
  amount: number;
  currency: string;
}

/** The classification side as it stands: the lines a reclassification would replace. */
export function classificationLines(txn: TxnSnapshot): StoredLine[] {
  return replaceableLines(txn.lines).map((l) => ({
    accountId: l.accountId,
    amount: l.amount,
    currency: l.currency,
  }));
}

/**
 * Puts back a classification side stored earlier (Undo of a confirmed AI proposal): the current
 * classification lines are replaced by exactly `lines`, which must carry the same total, and the
 * kind, rule and confidence go back as they were.
 */
export async function restoreClassification(
  ctx: Ctx,
  txn: TxnSnapshot,
  before: { lines: readonly StoredLine[]; kind: TxnKind; ruleId: string | null; confidence: number },
): Promise<void> {
  const current = replaceableLines(txn.lines);
  if (current.length === 0 || before.lines.length === 0 || sumAmounts(current) !== sumAmounts(before.lines)) {
    throw new NettError('conflict', 'this payment changed since, so it stays');
  }
  await ctx.tx`delete from nett.ledger_lines where id = any(${current.map((l) => l.id)}::uuid[])`;
  const rows = before.lines.map((l, i) => ({
    transaction_id: txn.id,
    account_id: l.accountId,
    amount_minor: l.amount,
    currency: l.currency,
    position: txn.lines.length + i,
  }));
  await ctx.tx`insert into nett.ledger_lines ${ctx.tx(rows)}`;
  await ctx.tx`
    update nett.transactions set kind = ${before.kind}, rule_id = ${before.ruleId}, confidence = ${before.confidence}
    where id = ${txn.id}`;
}

/**
 * The lines undoing a rule sends back to review: the classification side; or, when the rule filed
 * a transfer to another own place (every line is a money line), that place's line, but only while
 * no statement has confirmed it. Empty: nothing an undo may change.
 */
export function undoableLines(txn: TxnSnapshot): SnapshotLine[] {
  const replace = replaceableLines(txn.lines);
  if (replace.length > 0) return replace;
  const own = txn.lines.find((l) => isMoneyLine(l));
  return txn.lines.filter(
    (l) =>
      l !== own &&
      isMoneyLine(l) &&
      l.systemRole !== 'unassigned_payment' &&
      !l.statementBacked &&
      l.clearState !== 'cleared' &&
      l.clearState !== 'opening',
  );
}

/**
 * Files money in as a one-off asset sale (§3.3): the classification side moves to Asset sales and
 * the transaction becomes kind asset_sale, never income (planning ignores it). Never a rule. A later
 * re-classification recomputes the kind (asset_sale is not one of KEEP_KINDS).
 */
export async function recordAssetSale(ctx: Ctx, places: Places, txn: TxnSnapshot): Promise<void> {
  if (txn.state === 'void') throw new NettError('conflict', 'this transaction is void');
  if (moneySide(txn).amount <= 0) throw new NettError('invalid_input', 'only money in can be a sale');
  await replaceCounter(ctx, places, txn, {
    counter: () => ({ kind: 'place', place: { by: 'role', role: 'asset_sales' } }),
  });
  await ctx.tx`
    update nett.transactions set kind = 'asset_sale', rule_id = null, confidence = 100, classified_via = 'unknown'
    where id = ${txn.id}`;
}

/** Sends the classification back to Uncategorised / Unidentified (undoing a rule). */
export async function unclassify(
  ctx: Ctx,
  places: Places,
  txn: TxnSnapshot,
  role: 'uncategorised' | 'unidentified',
): Promise<void> {
  const place: PlaceRef = { by: 'role', role };
  const total = await replaceCounter(ctx, places, txn, {
    counter: () => ({ kind: 'place', place }),
    replace: undoableLines(txn),
  });
  const kind =
    role === 'unidentified' && !KEEP_KINDS.has(txn.kind) ? 'transfer' : kindAfter(txn.kind, null, total > 0);
  await ctx.tx`update nett.transactions set kind = ${kind}, rule_id = null, confidence = 30, classified_via = 'unknown'
                where id = ${txn.id}`;
}

/**
 * A person named by payee alias settled part of an unidentified credit (§5.5): `settled` goes to the
 * person, the rest stays on Unidentified (a person_overpaid question asks about it).
 */
export async function settlePart(
  ctx: Ctx,
  places: Places,
  txn: TxnSnapshot,
  part: { personId: string; settledMinor: number },
): Promise<void> {
  const person: PlaceRef = { by: 'id', accountId: places.get(part.personId).id };
  const unidentified: PlaceRef = { by: 'role', role: 'unidentified' };
  await replaceCounter(ctx, places, txn, {
    counter: (total) => {
      const rest = Math.abs(total) - part.settledMinor;
      const targets: { place: PlaceRef; weight: number }[] = [];
      if (part.settledMinor > 0) targets.push({ place: person, weight: part.settledMinor });
      if (rest > 0) targets.push({ place: unidentified, weight: rest });
      return { kind: 'weighted', places: targets };
    },
  });
  await ctx.tx`update nett.transactions set kind = 'settlement', confidence = 85, classified_via = 'builtin'
                where id = ${txn.id}`;
}

/** Both first-party clients use the web actor for a signed-in person. */
export function classifiedByActor(
  actor: Actor['type'],
  humanAction: 'entry' | 'edit' | 'answer',
): ClassifiedVia {
  if (actor === 'web') return humanAction;
  if (actor === 'oauth' || actor === 'agent_token') return 'agent';
  return 'unknown';
}
