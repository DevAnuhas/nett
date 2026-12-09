/** A statement may clear feed estimates through its usual matching. Hold a contradictory overlap. */
import { daysBetween } from '@nett/core/ledger/dates.ts';
import { normalizeMerchant } from '@nett/core/parsers/index.ts';
import type { ImportPlanInput, ReconciledPlan } from '@nett/core/reconcile/index.ts';
import type { Ctx } from '../db.ts';
import type { ImportResult } from '../contracts.ts';
import { selfCheckResult } from './import-result.ts';
import { finish, insertImport } from './import-store.ts';

interface FeedPosting {
  event_key: string;
  transaction_id: string;
  booked_on: string | null;
}

async function statementConflictsWithFeed(
  ctx: Ctx,
  input: ImportPlanInput,
  plan: ReconciledPlan,
): Promise<boolean> {
  const pending = input.pending.filter((line) => line.accountId === input.place.id);
  if (pending.length === 0) return false;
  const feed = await ctx.tx<FeedPosting[]>`
    select e.event_key, e.transaction_id, e.booked_on
    from nett.bank_feed_events e join nett.bank_feed_sources s
      on s.owner_id = e.owner_id and s.id = e.source_id
    where s.account_id = ${input.place.id} and e.transaction_id = any(${pending.map((line) => line.transactionId)}::uuid[])`;
  if (feed.length === 0) return false;
  const byTxn = new Map(feed.map((row) => [row.transaction_id, row]));
  const applied = new Set([...plan.matches, ...plan.pairings].map((row) => row.lineId));
  const incoming = new Set(plan.rows.map((row) => row.seq));
  const dates = input.statement.rows.filter((row) => incoming.has(row.seq));
  const groupAmounts = new Map<string, bigint>();
  for (const line of pending) {
    const event = byTxn.get(line.transactionId);
    if (event === undefined || !event.event_key.startsWith('group:')) continue;
    const group = event.event_key.slice(0, 42);
    groupAmounts.set(group, (groupAmounts.get(group) ?? 0n) + BigInt(line.amount));
  }
  return pending.some((line) => {
    const event = byTxn.get(line.transactionId);
    if (event === undefined || applied.has(line.lineId)) return false;
    const booked = event.booked_on;
    if (booked !== null && booked >= input.statement.periodStart && booked <= input.statement.periodEnd) {
      return true;
    }
    // A new statement row can overlap an unmatched estimate even without an exact booking date.
    const day = booked ?? line.purchaseDate;
    const name = normalizeMerchant(line.merchant ?? line.description);
    const group = groupAmounts.get(event.event_key.slice(0, 42));
    return dates.some((row) => {
      const near = [row.txnDate, row.valueDate].some(
        (date) => date !== null && Math.abs(daysBetween(day, date)) <= 7,
      );
      if (!near || Math.sign(row.amount) !== Math.sign(line.amount)) return false;
      return (
        group === BigInt(row.amount) ||
        Math.abs(row.amount - line.amount) <= 1 ||
        (name.length > 0 && name === normalizeMerchant(row.description))
      );
    });
  });
}

export async function holdOverlappingFeedImport(
  ctx: Ctx,
  args: { originalId: string; bankCode: string; input: ImportPlanInput; plan: ReconciledPlan },
): Promise<ImportResult | null> {
  if (!(await statementConflictsWithFeed(ctx, args.input, args.plan))) return null;
  const { place, statement } = args.input;
  const id = await insertImport(ctx, {
    originalId: args.originalId,
    bankCode: args.bankCode,
    format: statement.format,
    statement,
    accountId: place.id,
    status: 'held',
    selfCheck: selfCheckResult(args.plan.selfCheck, place.currency),
    ledgerClosing: null,
    difference: null,
    summary: null,
    heldReason: {
      kind: 'bank_feed_overlap',
      message: 'This statement overlaps an unresolved bank feed movement.',
    },
  });
  return finish(ctx, id);
}
