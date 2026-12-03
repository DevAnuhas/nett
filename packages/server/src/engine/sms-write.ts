/** Writing one SMS plan (ARCHITECTURE.md §5.1 step 5) in the caller's transaction. */
import type { SmsPlan } from '@nett/core/reconcile/index.ts';
import type { Ctx } from '../db.ts';
import type { IngestSmsResult } from '../contracts.ts';
import type { Places } from './places.ts';
import { asked, closeQuestions, persistQuestion } from '../questions-store.ts';
import { jsonValue } from './rows.ts';
import { bumpRuleHits, bumpTemplateHits, insertDrafts, insertEvidence } from './write.ts';

export type SmsOutcome = NonNullable<NonNullable<IngestSmsResult['detail']>['outcome']>;

export interface SmsWriteResult {
  outcome: SmsOutcome;
  transactionId: string | null;
  questionIds: string[];
}

async function linkDeclines(ctx: Ctx, eventIds: readonly string[], transactionId: string): Promise<void> {
  if (eventIds.length === 0) return;
  await ctx.tx`
    update nett.sms_events set linked_transaction_id = ${transactionId}, resolution = 'linked'
    where id = any(${[...eventIds]}::uuid[]) and resolution = 'none'`;
}

async function writeUnrouted(
  ctx: Ctx,
  plan: Extract<SmsPlan, { kind: 'unrouted' }>,
  originalId: string,
): Promise<SmsWriteResult> {
  const id = await persistQuestion(ctx, plan.question.draft);
  // Several SMS can wait on the same unknown card: the answer reprocesses every one of them.
  await ctx.tx`
    update nett.questions
    set context = jsonb_set(context, '{originalIds}',
                            coalesce(context->'originalIds', '[]'::jsonb) || ${ctx.tx.json(jsonValue([originalId]))})
    where id = ${id} and not (coalesce(context->'originalIds', '[]'::jsonb) @> ${ctx.tx.json(jsonValue([originalId]))})`;
  return { outcome: 'unrouted', transactionId: null, questionIds: asked([id]) };
}

async function writeEvent(
  ctx: Ctx,
  plan: Extract<SmsPlan, { kind: 'event' }>,
  originalId: string,
): Promise<SmsWriteResult> {
  const e = plan.event;
  const [row] = await ctx.tx<{ id: string }[]>`
    insert into nett.sms_events (original_id, kind, account_id, merchant, amount_minor, currency, occurred_at,
                                 linked_transaction_id, resolution)
    values (${originalId}, ${e.kind}, ${e.accountId}, ${e.merchant}, ${e.amountMinor}, ${e.currency}, ${e.occurredAt},
            ${e.linkedTransactionId}, ${e.resolution})
    returning id`;
  const eventId = row?.id ?? null;
  if (plan.voidTransactionId !== null) {
    await ctx.tx`
      update nett.transactions set state = 'void', void_reason = 'Cancelled by the bank'
      where id = ${plan.voidTransactionId} and state <> 'void'`;
    await closeQuestions(ctx, { transactionIds: [plan.voidTransactionId] }, 'superseded');
  }
  const questionIds = plan.question
    ? asked([await persistQuestion(ctx, plan.question.draft, { context: { eventId } })])
    : [];
  return { outcome: 'event', transactionId: plan.voidTransactionId ?? e.linkedTransactionId, questionIds };
}

export async function writeSmsPlan(
  ctx: Ctx,
  places: Places,
  plan: SmsPlan,
  original: { id: string; placeId: string | null },
): Promise<SmsWriteResult> {
  switch (plan.kind) {
    case 'create': {
      const id = crypto.randomUUID();
      await insertDrafts(ctx, places, [
        { id, draft: plan.txn.draft, evidence: [{ role: 'sms', originalId: original.id }] },
      ]);
      const questionIds = asked(
        await Promise.all(
          plan.txn.questions.map(async (q) => persistQuestion(ctx, q.draft, { transactionId: id })),
        ),
      );
      await bumpRuleHits(ctx, plan.txn.appliedRuleIds);
      await bumpTemplateHits(ctx, plan.txn.templateId === null ? [] : [plan.txn.templateId]);
      await linkDeclines(ctx, plan.linkDeclineEventIds, id);
      return { outcome: 'estimated', transactionId: id, questionIds };
    }
    case 'join': {
      if (plan.moveToPlace && original.placeId !== null) {
        await ctx.tx`update nett.ledger_lines set account_id = ${original.placeId} where id = ${plan.lineId}`;
      }
      await ctx.tx`
        update nett.transactions
        set merchant = coalesce(merchant, ${plan.merchant}), occurred_at = coalesce(occurred_at, ${plan.occurredAt}),
            original_amount_minor = coalesce(original_amount_minor, ${plan.original?.minor ?? null}),
            original_currency = coalesce(original_currency, ${plan.original?.currency ?? null}),
            fx_rate_ppm = coalesce(fx_rate_ppm, ${plan.fxRatePpm})
        where id = ${plan.transactionId}`;
      await insertEvidence(ctx, [
        { transactionId: plan.transactionId, role: 'sms', originalId: original.id },
      ]);
      await linkDeclines(ctx, plan.linkDeclineEventIds, plan.transactionId);
      return { outcome: 'joined', transactionId: plan.transactionId, questionIds: [] };
    }
    case 'pair': {
      if (original.placeId === null) throw new Error('a paired SMS has a place');
      await ctx.tx`update nett.ledger_lines set account_id = ${original.placeId} where id = ${plan.lineId}`;
      await ctx.tx`update nett.transactions set kind = 'transfer', confidence = 95 where id = ${plan.transactionId}`;
      await insertEvidence(ctx, [
        { transactionId: plan.transactionId, role: 'sms', originalId: original.id },
      ]);
      await closeQuestions(ctx, { ids: plan.resolveQuestionIds }, 'auto_resolved');
      return { outcome: 'joined', transactionId: plan.transactionId, questionIds: [] };
    }
    case 'event': {
      return writeEvent(ctx, plan, original.id);
    }
    case 'unrouted': {
      return writeUnrouted(ctx, plan, original.id);
    }
    case 'ignored': {
      return { outcome: 'ignored', transactionId: null, questionIds: [] };
    }
    default: {
      throw new TypeError('unknown SMS plan');
    }
  }
}
