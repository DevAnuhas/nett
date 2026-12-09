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
  feed_created: boolean;
}

function near(day: string, row: { txnDate: string; valueDate: string | null }): boolean {
  return [row.txnDate, row.valueDate].some((date) => date !== null && Math.abs(daysBetween(day, date)) <= 7);
}

/**
 * Whether an unmatched feed posting contradicts this statement. Statement rows the plan already
 * matched or paired to another record are accounted for, so only the rows it would create count. A
 * posting booked inside the period, a nearby same-sign row of about its amount or of its merchant,
 * or a row that is the exact sum of two same-day unmatched postings (a folded fee, whatever the
 * feed identity) all hold the import.
 */
async function statementConflictsWithFeed(
  ctx: Ctx,
  input: ImportPlanInput,
  plan: ReconciledPlan,
): Promise<boolean> {
  const pending = input.pending.filter((line) => line.accountId === input.place.id);
  if (pending.length === 0) return false;
  const feed = await ctx.tx<FeedPosting[]>`
    select e.event_key, e.transaction_id, e.booked_on, e.feed_created
    from nett.bank_feed_events e join nett.bank_feed_sources s
      on s.owner_id = e.owner_id and s.id = e.source_id
    where s.account_id = ${input.place.id} and e.transaction_id = any(${pending.map((line) => line.transactionId)}::uuid[])`;
  if (feed.length === 0) return false;
  const byTxn = new Map(feed.map((row) => [row.transaction_id, row]));
  const applied = new Set([...plan.matches, ...plan.pairings].map((row) => row.lineId));
  const created = new Set(plan.rows.filter((row) => row.outcome === 'created').map((row) => row.seq));
  const open = input.statement.rows.filter((row) => created.has(row.seq));
  const unmatched = pending.flatMap((line) => {
    const event = byTxn.get(line.transactionId);
    return event === undefined || applied.has(line.lineId)
      ? []
      : [{ line, day: event.booked_on ?? line.purchaseDate, event }];
  });
  const inPeriod = unmatched.some(
    ({ event }) =>
      event.booked_on !== null &&
      event.booked_on >= input.statement.periodStart &&
      event.booked_on <= input.statement.periodEnd,
  );
  if (inPeriod) return true;
  const overlaps = unmatched.some(({ line, day, event }) => {
    // A posting the feed made without a description has no name: its stored label is not one.
    const nameless = event.feed_created && line.merchant === null;
    const name = nameless ? '' : normalizeMerchant(line.merchant ?? line.description);
    return open.some(
      (row) =>
        near(day, row) &&
        Math.sign(row.amount) === Math.sign(line.amount) &&
        (Math.abs(row.amount - line.amount) <= 1 ||
          (name.length > 0 && name === normalizeMerchant(row.description))),
    );
  });
  if (overlaps) return true;
  return unmatched.some((a, i) =>
    unmatched
      .slice(i + 1)
      .some(
        (b) =>
          a.line.transactionId !== b.line.transactionId &&
          a.day === b.day &&
          Math.sign(a.line.amount) === Math.sign(b.line.amount) &&
          open.some((row) => near(a.day, row) && row.amount === a.line.amount + b.line.amount),
      ),
  );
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
