/**
 * Who reads a bank message, and how (ARCHITECTURE §5.1 step 3, D-030, D-048, D-131): the bank's
 * plug-in for a sender of a bank the person has, or, for a sender the person bound to one of their
 * accounts, that bank's learned face; the plug-in first, then the person's learned wordings.
 */
import { smsDropFor } from '@nett/core/formats/sms.ts';
import type { SmsDrop, SmsUnsureReading } from '@nett/core/formats/sms.ts';
import type { BankParser, ParsedSms } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import { boundAccount, boundPlace } from '../formats/senders.ts';
import { LEARNED_BANK } from '../formats/statements.ts';
import { readLearnedSms } from '../formats/sms-templates.ts';
import { markUsed } from '../formats/templates.ts';
import { learnedParser, parserByCode, parserBySender } from './parsers.ts';
import { STATEMENT_KINDS } from './places.ts';
import type { PlaceRow, Places, Profile } from './places.ts';

/** The learned wording that read a message, and what it could not read surely (null: all of it). */
export interface LearnedReading {
  id: string;
  unsure: string | null;
  /** When unsure: what it still read, and the direction its kind gives (the question asks these). */
  reading?: SmsUnsureReading;
}

export interface StoredSms {
  id: string;
  text: string;
  sender: string;
  receivedAt: string;
  /** A stored unread cancel's card (`parse.cancelCard`), for reprocessing its masked text (D-140). */
  cancelCard?: string | null;
}

/** A code whoever sent it: ingest's first check, before any lookup (D-132). */
export { isCodeForEverySender } from '@nett/core/formats/sms.ts';

/**
 * What a sender's route drops before anything is stored, once a code has already been dropped
 * whoever sent it (core `isCodeForEverySender`, ingest's first check; D-132), or null to keep it.
 * - From a sender the person bound: an alert-like message the filter cannot tell from a code, and a
 *   message about codes, passwords, sign-ins, devices or blocked cards (`security`, counted on
 *   Capture health); a bank's do-not-share warning on an alert of money that moved is read past.
 * - From every other sender, no sender or a contact's name: what `isOtp` drops (`otp`), as it has
 *   always judged, so a plug-in bank's alert keeps its do-not-share footer (Sampath's) on every route.
 */
export async function senderDrop(
  ctx: Ctx,
  sms: { sender: string; text: string },
  places: Places,
): Promise<SmsDrop | null> {
  const bound = await boundPlace(ctx, sms.sender, places);
  // The one decision the corpus pins (core sms-filter.corpus.test.ts).
  return smsDropFor(sms.text, { bound: bound !== null });
}

/** Whether the user has a live statement place (bank account or card) at this bank. */
export function hasStatementPlace(places: Places, bankCode: string): boolean {
  return places.list.some((p) => STATEMENT_KINDS.has(p.kind) && !p.archived && p.bankCode === bankCode);
}

/** The bank's plug-in, but only when the user has a (live) statement place at that bank (§5.1 step 3). */
export function allowedParser(sender: string, places: Places): BankParser | null {
  const parser = parserBySender(sender);
  if (!parser) return null;
  return hasStatementPlace(places, parser.bankCode) ? parser : null;
}

/**
 * The reader of an account's messages: its bank's plug-in when there is one (a number bound to a
 * ComBank account reads ComBank alerts), else its bank's learned face. Learned wordings follow.
 */
export function placeReader(place: PlaceRow): BankParser {
  return parserByCode(place.bankCode) ?? learnedParser(place.bankCode ?? LEARNED_BANK);
}

/**
 * The reader of a sender's texts. A sender the person bound reads as its account does, first: the
 * person's word stands even if a plug-in later claims the sender (D-132). Else the sender's bank's
 * plug-in when the person has that bank. Null: no bank of the person's sends from it.
 */
export async function senderReader(ctx: Ctx, sender: string, places: Places): Promise<BankParser | null> {
  const bound = await boundPlace(ctx, sender, places);
  return bound === null ? allowedParser(sender, places) : placeReader(bound);
}

/**
 * The plug-in's reading, else (when the plug-in does not read it) the person's learned wordings for
 * the sender, deterministically (D-131). A wording that matches but reads unsure stays unrecognised:
 * never guessed. The template's id comes back for the parse record.
 */
export async function readSms(
  ctx: Ctx,
  parser: BankParser,
  job: { sms: StoredSms; profile: Profile },
): Promise<{ parsed: ParsedSms; learned: LearnedReading | null }> {
  const { sms, profile } = job;
  const parsed = parseWith(parser, sms, profile.timeZone);
  if (parsed.type !== 'unrecognised') return { parsed, learned: null };
  const read = await readLearnedSms(ctx, sms.text, {
    sender: sms.sender,
    receivedAt: sms.receivedAt,
    timeZone: profile.timeZone,
    currency: profile.baseCurrency,
    bound: (await boundAccount(ctx, sms.sender)) !== null,
  });
  if (read === null) return { parsed, learned: null };
  if (read.read.kind === 'unsure') {
    const { facts, direction, smsKind } = read.read;
    const reading = { facts, direction, smsKind };
    return { parsed, learned: { id: read.row.id, unsure: read.read.reason, reading } };
  }
  await markUsed(ctx, read.row.id);
  return { parsed: read.read.parsed, learned: { id: read.row.id, unsure: null } };
}

/** Parses with the plug-in; plug-ins are total, but a throw is still treated as unrecognised. */
export function parseWith(parser: BankParser, sms: StoredSms, timeZone: string): ParsedSms {
  try {
    return parser.parseSms({ text: sms.text, sender: sms.sender, receivedAt: sms.receivedAt, timeZone });
  } catch {
    return { type: 'unrecognised' };
  }
}
