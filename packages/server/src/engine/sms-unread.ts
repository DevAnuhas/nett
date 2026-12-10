/**
 * A text a bank's own plug-in could not read (D-139): what of it is kept. A number out of place
 * could be a one-time code, so it is stored with every digit masked but its opening's figure, and
 * what Nett needs from it (the opening, when it opens like the bank's alert, and its shape for
 * Capture health) is read on the real text first, then never again.
 */
import { maskedSmsBody } from '@nett/core/formats/stored-sms.ts';
import { cleanText } from '@nett/core/parsers/shared/text.ts';
import type { AccountRef, BankParser, ParsedSms, SmsOpening } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import type { StoredSms } from './sms-reading.ts';
import { parserBySender } from './parsers.ts';
import { setSmsStatus } from './sms-write.ts';

/** What a message's structure looks like, for Capture health: never any part of the message. */
export type CaptureShape = 'amount' | 'amount_date' | 'date' | 'unlabelled';

/** Classify structure without retaining any part of the message. */
export function captureShape(text: string): CaptureShape {
  const normalized = text.normalize('NFKC');
  const amount = /\b(?:[A-Z]{3}|Rs\.?)\s*\p{Nd}+(?:[.,]\p{Nd}+)*/iu.test(normalized);
  const date = /\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4})\b/u.test(normalized);
  if (amount) return date ? 'amount_date' : 'amount';
  return date ? 'date' : 'unlabelled';
}

/** A plug-in's text it could not read: its opening, if any, and its shape, both read unmasked. */
export interface UnreadText {
  opening: SmsOpening | null;
  /** The card a cancellation names when nothing else of it reads: ask which purchase (D-140). */
  cancel: AccountRef | null;
  shape: CaptureShape;
}

/**
 * The text a bank's own plug-in, read by its sender id, could not read, or null for anything else:
 * a reading, a learned wording's, or a bound sender's text (its learning needs the text, D-132).
 */
export function unreadByPlugin(
  route: { parser: BankParser; parsed: ParsedSms; learned: unknown; sender: string },
  sms: { text: string; receivedAt: string; timeZone: string },
): UnreadText | null {
  if (route.learned !== null || route.parsed.type !== 'unrecognised') return null;
  if (parserBySender(route.sender)?.bankCode !== route.parser.bankCode) return null;
  const input = { ...sms, sender: route.sender };
  return {
    opening: route.parser.readSmsOpening?.(input) ?? null,
    cancel: route.parser.readUnreadCancel?.(input) ?? null,
    shape: captureShape(sms.text),
  };
}

/** The text as stored: as it came, or masked when its plug-in could not read it. */
export function storedSmsText(text: string, unread: UnreadText | null): string {
  return unread === null ? text : maskedSmsBody(text, unread.opening?.figure ?? null);
}

/**
 * What a masked text's parse record says of it: that it was masked, and the moment its opening
 * stamps, by which the retry check tells two held alerts of one masked shape apart.
 */
export function unreadRecord(unread: UnreadText): Record<string, string> {
  const at = unread.opening?.stamp ?? null;
  const card = unread.cancel?.kind === 'card_last4' ? unread.cancel.value : null;
  return {
    masked: 'digits',
    ...(at === null ? {} : { stampedAt: at }),
    ...(card === null ? {} : { cancelCard: card }),
  };
}

/**
 * What processing reads of an unread text: ingest's own reading, else, for a stored masked text
 * reprocessed later (a card routed), the cancel its record kept. Its masked text reads no further.
 */
export function unreadOf(sms: StoredSms, given: UnreadText | undefined): UnreadText | undefined {
  if (given !== undefined) return given;
  const card = sms.cancelCard ?? null;
  return card === null
    ? undefined
    : { opening: null, cancel: { kind: 'card_last4', value: card }, shape: 'unlabelled' };
}

/** A text no single bank claims, read unmasked for its shape alone (D-139). */
export function unclaimedText(text: string): UnreadText {
  return { opening: null, cancel: null, shape: captureShape(text) };
}

/** Marks a stored unclaimed text unread and counted (Capture health), with no bank and no question. */
export async function keepUnclaimed(ctx: Ctx, id: string, unread: UnreadText): Promise<void> {
  await setSmsStatus(ctx, id, 'ignored', {
    result: 'unrecognised',
    ...unreadRecord(unread),
    captureShape: unread.shape,
  });
}

/**
 * Whether a text starts as one of a bank's alerts, by its signatures: from its first word, past
 * ComBank's own greeting, never an alert quoted after other words ('fwd: …', 'haha …', D-140).
 */
export function matchesSignature(parser: BankParser, text: string): boolean {
  const clean = cleanText(text);
  return Object.values(parser.smsAlertSignatures)
    .flat()
    .some((source) =>
      new RegExp(String.raw`^\s*(?:dear\s+cardholder\s*,?\s*)?(?:${source})`, 'iu').test(clean),
    );
}
