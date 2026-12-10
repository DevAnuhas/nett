/** Writing one SMS plan (ARCHITECTURE.md §5.1 step 5) in the caller's transaction. */
import { dateInZone } from '@nett/core/ledger/dates.ts';
import type { ParsedSms } from '@nett/core/types.ts';
import type { SmsPlan } from '@nett/core/reconcile/index.ts';
import type { Ctx } from '../db.ts';
import type { IngestSmsResult } from '../contracts.ts';
import type { PlaceRow, Places, Profile } from './places.ts';
import { heldMark, matchFeedEvidence } from './feed-duplicates.ts';
import { asked, closeQuestions, persistQuestion } from '../questions-store.ts';
import { jsonValue } from './rows.ts';
import { bumpRuleHits, bumpTemplateHits, insertDrafts, insertEvidence } from './write.ts';

export type SmsOutcome = NonNullable<NonNullable<IngestSmsResult['detail']>['outcome']>;

export interface SmsWriteResult {
  outcome: SmsOutcome;
  transactionId: string | null;
  questionIds: string[];
}

type OriginalStatus = 'parsed' | 'ignored' | 'unrouted' | 'failed';

export async function setSmsStatus(
  ctx: Ctx,
  id: string,
  status: OriginalStatus,
  parse: Record<string, unknown>,
): Promise<void> {
  // A masked text stays marked masked, with the stamp its retry check reads, whatever is said of it
  // next: an answer, a hold, a reprocess (D-139).
  await ctx.tx`
    update nett.originals set status = ${status},
      parse = jsonb_strip_nulls(jsonb_build_object(
                'masked', parse->'masked', 'stampedAt', parse->'stampedAt', 'cancelCard', parse->'cancelCard'))
              || ${ctx.tx.json(jsonValue(parse))}
    where id = ${id}`;
}

export async function writeSmsFeedOverlap(
  ctx: Ctx,
  input: {
    place: PlaceRow | null;
    parsed: ParsedSms;
    profile: Profile;
    originalId: string;
    parse: Record<string, unknown>;
  },
): Promise<SmsWriteResult | null> {
  const { place, parsed, profile, originalId, parse } = input;
  if (
    place === null ||
    (parsed.type !== 'card_purchase' &&
      parsed.type !== 'account_credit' &&
      parsed.type !== 'atm_withdrawal' &&
      parsed.type !== 'transfer_out')
  ) {
    return null;
  }
  const date = dateInZone(parsed.occurredAt, profile.timeZone);
  const merchant = parsed.type === 'card_purchase' ? parsed.merchantRaw : null;
  const amount = {
    minor: parsed.type === 'account_credit' ? parsed.amount.minor : -parsed.amount.minor,
    currency: parsed.amount.currency,
  };
  const overlap = await matchFeedEvidence(
    ctx,
    {
      accountId: place.id,
      date,
      amount,
      description: merchant,
    },
    'sms',
  );
  if (overlap.kind === 'none') return null;
  if (overlap.kind === 'hold') {
    // Kept with its facts so the review queue can say what was held (never its text), and a later
    // payment can be matched to it by the same test as the SMS join: amount, day and merchant.
    await setSmsStatus(ctx, originalId, 'unrouted', {
      ...parse,
      accountId: place.id,
      ...heldMark(ctx),
      held: { amount, date, merchant },
    });
    return { outcome: 'unrouted', transactionId: null, questionIds: [] };
  }
  await insertEvidence(ctx, [{ transactionId: overlap.transactionId, role: 'sms', originalId }]);
  await setSmsStatus(ctx, originalId, 'parsed', { ...parse, accountId: place.id });
  return { outcome: 'joined', transactionId: overlap.transactionId, questionIds: [] };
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

/**
 * A bank message held because a learned wording could not read it surely, or because learning
 * refused its wording (D-132): never guessed. Stored 'unrouted' with `parse.error`
 * 'learned_unsure' and what was unsure, beside the bank feed's holds (D-128); nothing is written
 * for it until the person answers (formats/unsure-sms.ts).
 */
export const LEARNED_UNSURE = 'learned_unsure';

export interface UnsureHold {
  /**
   * read: a learned wording matched, but its amount, date or account did not read; or a plug-in's
   * alert did not read exactly and only its opening did (D-139). wording: learning refused it.
   */
  reason: 'read' | 'wording';
  /** What was unsure, or the check that refused the wording: a code, never the message. */
  detail: string;
}

export async function holdUnsure(
  ctx: Ctx,
  originalId: string,
  parse: Record<string, unknown>,
  held: UnsureHold,
): Promise<SmsWriteResult> {
  await mergeSmsStatus(ctx, originalId, 'unrouted', { ...parse, error: LEARNED_UNSURE, held });
  return { outcome: 'unrouted', transactionId: null, questionIds: [] };
}

/**
 * Sets a stored message's status and adds to its parse record, keeping what it already says (who
 * read it, its shape for Capture health): a hold or an unread mark never erases the record.
 */
export async function mergeSmsStatus(
  ctx: Ctx,
  id: string,
  status: 'unrouted' | 'ignored',
  parse: Record<string, unknown>,
): Promise<void> {
  await ctx.tx`
    update nett.originals set status = ${status},
      parse = coalesce(parse, '{}'::jsonb) || ${ctx.tx.json(jsonValue(parse))}
    where id = ${id}`;
}
