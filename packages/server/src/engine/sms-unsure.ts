/**
 * Unsure bank messages (D-132): a message a learned wording could not read surely, or the example of
 * a wording learning refused, is held and, when an amount read, asked as a single `sms_unsure`
 * question installed builds show and answer by option id (core `smsUnsureQuestion`). Nothing is
 * written for it until the person answers (formats/unsure-sms.ts). And the account a message is
 * for: the one its digits name, else the one its sender is bound to.
 */
import type { SmsUnsureReading } from '@nett/core/formats/sms.ts';
import { dateInZone } from '@nett/core/ledger/dates.ts';
import { smsUnsureQuestion } from '@nett/core/questions/drafts.ts';
import type { Ctx } from '../db.ts';
import { boundPlace } from '../formats/senders.ts';
import { asked, persistQuestion } from '../questions-store.ts';
import { STATEMENT_KINDS } from './places.ts';
import type { PlaceRow, Places } from './places.ts';
import { routeRef } from './routing.ts';
import { holdUnsure } from './sms-write.ts';
import type { SmsWriteResult, UnsureHold } from './sms-write.ts';

/** The account a message is for: the one its digits name at its bank, else its sender's (D-132). */
export async function accountFor(
  ctx: Ctx,
  read: {
    places: Places;
    bankCode: string;
    account: SmsUnsureReading['facts']['account'];
    sender: string;
  },
): Promise<PlaceRow | null> {
  const named = read.account === null ? null : await routeRef(ctx, read.places, read.bankCode, read.account);
  return named ?? (await boundPlace(ctx, read.sender, read.places));
}

/**
 * Holds an unsure message and, when its amount read and the person has a bank account or card,
 * asks about it. Without an amount there is nothing to post, so it stays held, unasked.
 */
export async function askUnsure(
  ctx: Ctx,
  job: {
    sms: { id: string; sender: string; receivedAt: string };
    places: Places;
    timeZone: string;
    bankCode: string;
    parse: Record<string, unknown>;
    held: UnsureHold;
    reading: SmsUnsureReading | null;
  },
): Promise<SmsWriteResult> {
  const result = await holdUnsure(ctx, job.sms.id, job.parse, job.held);
  const facts = job.reading?.facts ?? null;
  const accounts = job.places.list
    .filter((p) => STATEMENT_KINDS.has(p.kind) && !p.archived)
    .map((p) => ({ id: p.id, name: p.name }))
    .toSorted((a, b) => a.name.localeCompare(b.name));
  if (facts === null || facts.amount === null || accounts.length === 0) return result;
  const likely = await accountFor(ctx, {
    places: job.places,
    bankCode: job.bankCode,
    account: facts.account,
    sender: job.sms.sender,
  });
  const draft = smsUnsureQuestion({
    originalId: job.sms.id,
    amount: facts.amount,
    sender: job.sms.sender,
    accounts,
    likelyAccountId: likely?.id ?? null,
    direction: job.reading?.direction ?? null,
    day: dateInZone(new Date(facts.occurredAt ?? job.sms.receivedAt), job.timeZone),
    merchant: facts.merchant,
    reason: job.held.reason,
  });
  return { ...result, questionIds: asked([await persistQuestion(ctx, draft, { push: false })]) };
}
