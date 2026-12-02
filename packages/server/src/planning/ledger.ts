/**
 * Writes the two kinds of transaction planning creates itself: an estimated starting balance
 * (createAccount) and the estimated payday savings transfer (applySavingsDecision). Both are
 * plain double-entry transactions; the engine owns everything that touches statements.
 */
import type { ActorType, Currency, Minor, TxnKind, TxnSource, TxnState } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import { one } from '../db.ts';

export interface SimpleLine {
  accountId: string;
  amountMinor: Minor;
  currency: Currency;
  memo?: string;
}

export interface SimpleTransaction {
  kind: TxnKind;
  state: TxnState;
  source: TxnSource;
  purchaseDate: string;
  description: string;
  note?: string | null;
  lines: SimpleLine[];
}

/** manual for people in the web app, agent for agents, system for jobs. */
export function sourceFor(actor: ActorType): TxnSource {
  if (actor === 'agent_token' || actor === 'oauth') return 'agent';
  if (actor === 'system') return 'system';
  return 'manual';
}

/** ≥ 2 non-zero lines that sum to zero per currency (the database checks again at commit). */
export function assertSimpleBalanced(lines: readonly SimpleLine[]): void {
  if (lines.length < 2) throw new Error('a transaction needs at least two lines');
  const sums = new Map<Currency, number>();
  for (const line of lines) {
    if (!Number.isSafeInteger(line.amountMinor) || line.amountMinor === 0) {
      throw new Error(`invalid line amount: ${line.amountMinor}`);
    }
    sums.set(line.currency, (sums.get(line.currency) ?? 0) + line.amountMinor);
  }
  for (const [currency, sum] of sums) {
    if (sum !== 0) throw new Error(`transaction does not balance in ${currency}: off by ${sum}`);
  }
}

export async function insertTransaction(ctx: Ctx, txn: SimpleTransaction): Promise<string> {
  assertSimpleBalanced(txn.lines);
  const { id } = one(
    await ctx.tx<{ id: string }[]>`
      insert into nett.transactions (kind, state, source, purchase_date, description, confidence, note)
      values (${txn.kind}, ${txn.state}, ${txn.source}, ${txn.purchaseDate}, ${txn.description}, 100,
              ${txn.note ?? null})
      returning id`,
  );
  const { lines } = txn;
  await ctx.tx`
    insert into nett.ledger_lines (transaction_id, account_id, amount_minor, currency, memo, position)
    select ${id}, l.account_id, l.amount_minor, l.currency, l.memo, l.position
    from unnest(${lines.map((l) => l.accountId)}::uuid[], ${lines.map((l) => l.amountMinor)}::bigint[],
                ${lines.map((l) => l.currency)}::text[], ${lines.map((l) => l.memo ?? null)}::text[],
                ${lines.map((_, position) => position)}::smallint[])
         as l(account_id, amount_minor, currency, memo, position)`;
  if (txn.source === 'manual' || txn.source === 'agent') {
    await ctx.tx`insert into nett.evidence (transaction_id, role) values (${id}, ${txn.source})`;
  }
  return id;
}
