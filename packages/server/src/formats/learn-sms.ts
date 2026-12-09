// oxlint-disable import/max-dependencies -- the learn flow ties the gate, the call, the template and the SMS pipeline together
/**
 * Learning a bank message's wording (docs/learned-formats.md §8.2, D-131), from one message Nett
 * already stored and could not read (its plug-in or learned wordings did not match). Like the
 * statement flow, no transaction stays open across the model call:
 *
 *   0. the switch: off means no read, no request, no call (`ai_unavailable` off);
 *   1. a short transaction: the stored message (RLS, locked), its sender one the person added,
 *      a reading that already works (then it is processed and nothing is sent), the security
 *      filter and the mask (a code or security message is refused here, before any request
 *      exists), the gate, the rate and the reserved spend;
 *   2. the call; 3. its settlement;
 *   4. code resolves the answer against the masked example and the real message (core sms.ts):
 *      the slots each kind needs, the bank's own words agreeing with the direction, a date that
 *      reads near the day it arrived, a sure reading of the real message;
 *   5. one transaction: the wording saved and the message processed by it, or the refusal kept.
 */
import { MAX_SMS_EXAMPLE, maskSmsExample, resolveSmsTemplate } from '@nett/core/formats/sms.ts';
import { cleanText } from '@nett/core/parsers/shared/text.ts';
import { normalizeSender } from '@nett/core/sender.ts';
import type { SmsTemplateOutput } from '@nett/core/formats/sms.ts';
import type { AiPorts } from '../contracts-ai-model.ts';
import type { FormatModelPort, SmsTemplateRequest } from '../contracts-formats.ts';
import type { Actor, Ctx, Sql } from '../db.ts';
import { audit, isRefusal, withUser } from '../db.ts';
import { aiUnavailable, NettError } from '../errors.ts';
import { callAi, settleCall } from '../ai/explain-calls.ts';
import type { CallResult } from '../ai/explain-calls.ts';
import { currencyOf, loadPlaces, loadProfile } from '../engine/places.ts';
import { processSms } from '../engine/sms.ts';
import { askUnsure } from '../engine/sms-unsure.ts';
import { mergeSmsStatus } from '../engine/sms-write.ts';
import { readSms, senderReader } from '../engine/sms-reading.ts';
import type { StoredSms } from '../engine/sms-reading.ts';
import { LEARN_DEPS, learnErrorDetail, reserveLearning } from './learn-common.ts';
import type { LearnDeps } from './learn-common.ts';
import { smsTemplateRequest } from './payload.ts';
import { boundAccount, boundPlace } from './senders.ts';
import { rejectSmsTemplate, saveSmsTemplate } from './sms-templates.ts';

export type LearnSmsAuditAction = 'web.learn_sms_format';

export interface SmsFormatCaller {
  actor: Actor;
  audit: { action: LearnSmsAuditAction };
}

export interface LearnSmsResult {
  /** learned: a new wording read the message; read: it already read; refused: code would not keep it. */
  status: 'learned' | 'read' | 'refused';
  /** What processing the message did (an estimate, a question, …), when it was processed. */
  outcome: string | null;
  transactionId: string | null;
  /** refused: why, as the resolver said it (a code, never the message). */
  failure: string | null;
}

type Prepared =
  | { kind: 'done'; result: LearnSmsResult }
  | {
      kind: 'call';
      port: FormatModelPort;
      callId: string;
      request: SmsTemplateRequest;
      sms: StoredSms;
      bankCode: string;
      accountId: string | null;
      currency: string;
      timeZone: string;
    };

interface OriginalRow {
  id: string;
  sender: string | null;
  body: string | null;
  received_at: Date;
  status: string;
}

/**
 * The stored message, locked for this transaction: two learnings of one message (two tabs, two
 * devices) run one after the other, and the second finds it read, whether a saved wording already
 * read it or the model's did (D-132).
 */
async function storedMessage(ctx: Ctx, originalId: string): Promise<StoredSms> {
  const [row] = await ctx.tx<OriginalRow[]>`
    select id, sender, body, received_at, status from nett.originals
    where id = ${originalId} and kind = 'sms' for update`;
  if (row === undefined || row.sender === null || row.body === null) {
    throw new NettError('not_found', 'message not found');
  }
  if (row.status !== 'ignored') throw new NettError('invalid_input', 'Nett already read this message.');
  return { id: row.id, sender: row.sender, text: row.body, receivedAt: row.received_at.toISOString() };
}

async function processed(
  ctx: Ctx,
  sms: StoredSms,
  status: LearnSmsResult['status'],
): Promise<LearnSmsResult> {
  const result = await processSms(ctx, sms);
  return { status, outcome: result.outcome, transactionId: result.transactionId, failure: null };
}

/** A message with nothing to learn from, or too long to send: its own words, not a security refusal. */
function refuseUnlearnable(text: string): void {
  const t = cleanText(text);
  if (t === '') throw new NettError('invalid_input', 'There’s nothing in this message to learn from.');
  if (t.length > MAX_SMS_EXAMPLE) {
    throw new NettError('invalid_input', 'This message is too long for Nett to learn its wording.');
  }
}

/** Step 1, one short transaction. */
async function prepare(
  ctx: Ctx,
  ports: AiPorts | null,
  job: { originalId: string; deps: LearnDeps },
): Promise<Prepared> {
  const sms = await storedMessage(ctx, job.originalId);
  const [places, profile] = await Promise.all([loadPlaces(ctx), loadProfile(ctx)]);
  // Only from a sender the person added, bound to a live account (D-132): a plug-in bank's sender
  // they never bound, or one whose account they archived, is never sent to learn from.
  const account = await boundPlace(ctx, sms.sender, places);
  if (account === null) {
    // Archived by its account's own flag: a binding alone says nothing about the account.
    const bound = await boundAccount(ctx, sms.sender);
    const archived = bound !== null && places.byId.get(bound)?.archived === true;
    throw new NettError(
      'invalid_input',
      archived
        ? 'This sender’s account is archived, so Nett doesn’t learn from its messages.'
        : 'Nett learns a wording only from a sender you added. Add this sender under Bank SMS first.',
    );
  }
  const reader = await senderReader(ctx, sms.sender, places);
  if (reader === null) throw new NettError('invalid_input', 'No bank of yours sends from this sender.');
  const already = await readSms(ctx, reader, { sms, profile });
  if (already.parsed.type !== 'unrecognised') {
    return { kind: 'done', result: await processed(ctx, sms, 'read') };
  }
  // One-time codes never reach storage; security messages from a bank's sender stop here.
  refuseUnlearnable(sms.text);
  const masked = maskSmsExample(sms.text);
  if (masked === null) {
    throw new NettError(
      'invalid_input',
      'Nett doesn’t learn from messages about codes, passwords or your security.',
    );
  }
  const live = await job.deps.gate(ctx, ports);
  if (live.formats === undefined) throw aiUnavailable('off');
  const callId = await reserveLearning(ctx, job.deps, 'sms_format');
  return {
    kind: 'call',
    port: live.formats,
    callId,
    request: smsTemplateRequest(normalizeSender(sms.sender), masked),
    sms,
    bankCode: reader.bankCode,
    accountId: account.id,
    currency: currencyOf(account),
    timeZone: profile.timeZone,
  };
}

/** Steps 4 and 5: code decides, then one transaction saves and processes, or keeps the refusal. */
async function write(
  ctx: Ctx,
  answer: SmsTemplateOutput,
  prepared: Extract<Prepared, { kind: 'call' }>,
): Promise<LearnSmsResult> {
  const { sms, request } = prepared;
  // Two learnings of one message: the second finds it read and changes nothing.
  const [row] = await ctx.tx<{ status: string }[]>`
    select status::text as status from nett.originals where id = ${sms.id} for update`;
  if (row?.status !== 'ignored') return { status: 'read', outcome: null, transactionId: null, failure: null };
  const resolved = resolveSmsTemplate(
    answer,
    { masked: request.text, text: sms.text },
    {
      sender: sms.sender,
      receivedAt: sms.receivedAt,
      timeZone: prepared.timeZone,
      currency: prepared.currency,
      bound: prepared.accountId !== null,
    },
  );
  if (!resolved.ok) {
    await rejectSmsTemplate(ctx, {
      sender: normalizeSender(sms.sender),
      bankCode: prepared.bankCode,
      failure: resolved.failure,
      callId: prepared.callId,
    });
    // The model found no transaction: the message stays as stored. Any other refusal is unsure,
    // so the example is held for the person, never guessed (D-132).
    if (resolved.failure === 'not_a_transaction') {
      // Recorded on the message, so it is not offered to learn again (unread-sms.ts).
      await mergeSmsStatus(ctx, sms.id, 'ignored', { learnRefused: resolved.failure });
      return { status: 'refused', outcome: null, transactionId: null, failure: resolved.failure };
    }
    const asked = await askUnsure(ctx, {
      sms,
      places: await loadPlaces(ctx),
      timeZone: prepared.timeZone,
      bankCode: prepared.bankCode,
      parse: { learned: null },
      // What was unsure: its amount, when that is why nothing is asked; else why it was refused.
      held: { reason: 'wording', detail: resolved.unsureOf ?? resolved.failure },
      reading: resolved.reading ?? null,
    });
    return { status: 'refused', outcome: asked.outcome, transactionId: null, failure: resolved.failure };
  }
  await saveSmsTemplate(ctx, {
    template: resolved.template,
    bankCode: prepared.bankCode,
    accountId: prepared.accountId,
    callId: prepared.callId,
  });
  return processed(ctx, sms, 'learned');
}

/** Learns the wording of one stored message and processes the message by it. See the module comment. */
export async function learnSmsFormat(
  sql: Sql,
  caller: SmsFormatCaller,
  ports: AiPorts | null,
  job: { originalId: string; now: Date; deps?: LearnDeps },
): Promise<LearnSmsResult> {
  const deps = job.deps ?? LEARN_DEPS;
  const { actor } = caller;
  const { action } = caller.audit;
  const now = { now: job.now };
  try {
    if (!deps.on()) throw aiUnavailable('off');
    const prepared = await withUser(
      sql,
      actor,
      async (ctx) => prepare(ctx, ports, { originalId: job.originalId, deps }),
      now,
    );
    if (prepared.kind === 'done') {
      await audit(sql, actor, {
        action,
        outcome: 'ok',
        targetType: 'original',
        targetId: job.originalId,
        detail: { status: 'read', called: false },
      });
      return prepared.result;
    }
    const call: CallResult<SmsTemplateOutput> = await callAi(
      async (signal) => prepared.port.learnSmsTemplate(prepared.request, signal),
      { startedAt: job.now, timeoutMs: deps.settings.modelTimeoutMs, clock: deps.clock },
    );
    await withUser(sql, actor, async (ctx) => settleCall(ctx, prepared.callId, call), now);
    if (!call.ok) throw call.error;
    const { value } = call.answer;
    const result = await withUser(sql, actor, async (ctx) => write(ctx, value, prepared), now);
    const detail = {
      status: result.status,
      called: true,
      ...(result.failure === null ? {} : { failure: result.failure }),
    };
    await audit(sql, actor, {
      action,
      outcome: 'ok',
      targetType: 'original',
      targetId: job.originalId,
      detail,
    });
    return result;
  } catch (error) {
    await audit(sql, actor, {
      action,
      outcome: isRefusal(error) ? 'denied' : 'error',
      detail: learnErrorDetail(error),
    }).catch(() => null);
    throw error;
  }
}
