/**
 * Who reads a bank message, and how (ARCHITECTURE §5.1 step 3, D-030, D-048, D-131): the bank's
 * plug-in for a sender of a bank the person has, or, for a sender the person bound to one of their
 * accounts, that bank's learned face; the plug-in first, then the person's learned wordings.
 */
import { isSecurityText } from '@nett/core/formats/sms.ts';
import type { SmsUnsureReading } from '@nett/core/formats/sms.ts';
import { isOtp } from '@nett/core/parsers/index.ts';
import type { BankParser, ParsedSms } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import { boundPlace } from '../formats/senders.ts';
import { LEARNED_BANK } from '../formats/statements.ts';
import { readLearnedSms } from '../formats/sms-templates.ts';
import { markUsed } from '../formats/templates.ts';
import { learnedParser, parserBySender } from './parsers.ts';
import { STATEMENT_KINDS } from './places.ts';
import type { Places, Profile } from './places.ts';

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
}

/**
 * Dropped before anything is stored: a one-time code from anyone, and a security message (codes,
 * passwords, sign-ins, devices, blocked cards) from any sender no plug-in reads, which is a sender
 * the person bound (D-132). A plug-in bank's own security texts are read by its plug-in, as before.
 */
export function codeOrSecurity(sender: string, text: string): boolean {
  return isOtp(text) || (parserBySender(sender) === null && isSecurityText(text));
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
 * The reader of a sender's texts: its bank's plug-in when the person has that bank, else, for a
 * sender the person bound to one of their accounts (D-131), that bank's learned face. Null: no
 * bank of the person's sends from it.
 */
export async function senderReader(ctx: Ctx, sender: string, places: Places): Promise<BankParser | null> {
  const plugin = allowedParser(sender, places);
  if (plugin !== null) return plugin;
  if (parserBySender(sender) !== null) return null;
  const place = await boundPlace(ctx, sender, places);
  return place === null ? null : learnedParser(place.bankCode ?? LEARNED_BANK);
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
  });
  if (read === null) return { parsed, learned: null };
  if (read.read.kind === 'unsure') {
    const { facts, direction } = read.read;
    return { parsed, learned: { id: read.row.id, unsure: read.read.reason, reading: { facts, direction } } };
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
