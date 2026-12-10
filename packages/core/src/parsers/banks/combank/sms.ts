/**
 * Commercial Bank of Ceylon SMS alerts (sender COMBANK). Templates: docs/bank-formats.md "Bank A".
 * Total: unknown or malformed text is { type: 'unrecognised' }, OTPs are { type: 'otp' }.
 */
import type { AccountRef, ParsedSms, SmsInput, SmsOpening, TextSpan } from '../../../types.ts';
import { descriptorCountry, normalizeMerchant } from '../../merchant.ts';
import { isOtp } from '../../otp.ts';
import {
  addDays,
  instantToLocal,
  isoDate,
  localToIso,
  parseIsoInstant,
  SRI_LANKA_TIME_ZONE,
} from '../../shared/dates.ts';
import { holdsCodeRun } from '../../shared/digits.ts';
import {
  MAX_CLOCK_SKEW_MS,
  OTP,
  UNRECOGNISED,
  accountRefFromPrinted,
  dayToAsk,
  figureMoney,
  isCurrencyWord,
  ownText,
  parseClock,
  positiveMoney,
  smsTimestamp,
} from '../../shared/sms.ts';
import { SAMPATH_ALERT_SIGNATURES } from '../sampath/signatures.ts';
import { cleanText, collapseSpaces } from '../../shared/text.ts';
import type { COMBANK_ALERT_SIGNATURES } from './signatures.ts';

const CCY = String.raw`[a-z]{3}|rs\.?`;
const AMOUNT = String.raw`\d[\d,]*(?:\.\d+)?`;
const DATE = String.raw`\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}`;
const TIME = String.raw`\d{1,2}[:.]\d{2}`;
const MERIDIEM = String.raw`(?:\s*(?<ampm>[ap])\.?\s*m\.?)?`;
const GREETING = String.raw`^(?:dear\s+cardholder\s*,?\s*)?`;
const CARD = String.raw`(?:(?:debit|credit)\s+)?card\s+ending\s+(?:with\s+)?#?\s*(?<last4>\d{4})(?!\d)`;
const WHEN = String.raw`on\s+(?<date>${DATE})\s+(?<time>${TIME})${MERIDIEM}`;
/** The ATM's digital-receipt line, the one text ComBank prints after a withdrawal's card. */
const RECEIPT = String.raw`(?:\s*click\s+link\s+to\s+view\s+the\s+digital\s+receipt\s+for\s+withdrawal\s+performed\s+at\s+combank\s+atms\s+https:\/\/vas\.combank\.net\/rec\/[a-z0-9]{16})?`;
/** The account a credit names: its 10 to 12 digits, or masked to its last four. */
const CREDITED = String.raw`\d{10,12}|[x*]{2,}\d{4}`;
/**
 * A phone number glued to its mask, as a foreign merchant's descriptor prints it ('+100****0000'):
 * a plus, a country code of 1 to 3 digits, two stars or more, the last four digits, standing alone.
 */
const MASKED_NUMBER = /(?<![\p{L}\p{N}])\+\d{1,3}\*{2,}\d{4}(?![\p{L}\p{N}])/gu;

/** Whether a name or a note holds a number a code could be, a masked phone number set aside. */
function holdsCode(text: string | undefined): boolean {
  return holdsCodeRun((text ?? '').replaceAll(MASKED_NUMBER, ' '));
}

const PURCHASE = new RegExp(
  String.raw`${GREETING}purchase\s+at\s+(?<merchant>.+?)\s+for\s+(?<ccy>${CCY})\s*(?<amount>${AMOUNT})\s+${WHEN}\s+has\s+been\s+authori[sz]ed\s+on\s+your\s+${CARD}\s*\.?$`,
  'iu',
);
const DECLINE = new RegExp(
  String.raw`${GREETING}your\s+card\s+was\s+declined(?:\s+due\s+to\s+(?<reason>[^.]+?))?\s*\.\s*the\s+attempted\s+transaction\s+amount\s+was\s+(?<ccy>${CCY})\s*(?<amount>${AMOUNT})\s+at\s+(?<merchant>.+?)\s+${WHEN}(?:\s*\.?\s*please\s+check\s+your\s+balance\s+and\s+try\s+again)?\s*\.?$`,
  'iu',
);
const CANCEL = new RegExp(
  String.raw`^your\s+transaction\s+at\s+(?<merchant>.+?)\s+on\s+your\s+${CARD}\s+has\s+been\s+cancell?ed\s*\.?$`,
  'iu',
);
const ATM = new RegExp(
  String.raw`${GREETING}(?:cash\s+)?withdrawal\s+at\s+(?<location>.+?)\s+for\s+(?<ccy>${CCY})\s*(?<amount>${AMOUNT})\s+${WHEN}\s+from\s+(?:your\s+)?${CARD}\s*\.?${RECEIPT}$`,
  'iu',
);
const CREDIT = new RegExp(
  String.raw`^credit\s+for\s+(?<ccy>${CCY})\s*(?<amount>${AMOUNT})\s+to\s+(?:a\/?c\s+)?(?<acct>${CREDITED})\s+at\s+(?<time>${TIME})${MERIDIEM}(?:\s+at\s+(?<channel>.+?))?\s*\.?$`,
  'iu',
);

export { COMBANK_ALERT_SIGNATURES } from './signatures.ts';

/** What this parser returns: one of its signed alert types, an OTP or unrecognised. */
type ComBankSms =
  | Extract<ParsedSms, { type: keyof typeof COMBANK_ALERT_SIGNATURES }>
  | typeof OTP
  | typeof UNRECOGNISED;

/** A credit time more than this far after the receive time belongs to the previous day. */
const CLOCK_SKEW_SECONDS = MAX_CLOCK_SKEW_MS / 1000;

type Groups = Record<string, string | undefined>;

function cardPurchase(g: Groups, timeZone: string): ComBankSms | null {
  if (holdsCode(g.merchant)) return null;
  const amount = positiveMoney(g.ccy ?? '', g.amount ?? '');
  const occurredAt = smsTimestamp(g.date ?? '', g.time ?? '', g.ampm, timeZone);
  if (!amount || occurredAt === null || g.last4 === undefined) return null;
  const merchantRaw = collapseSpaces(g.merchant ?? '');
  const country = descriptorCountry(merchantRaw);
  return {
    type: 'card_purchase',
    account: { kind: 'card_last4', value: g.last4 },
    merchantRaw,
    merchant: normalizeMerchant(merchantRaw),
    ...(country === undefined ? {} : { country }),
    amount,
    occurredAt,
    channel: 'card',
  };
}

function declined(g: Groups, timeZone: string): ComBankSms | null {
  if (holdsCode(g.merchant) || holdsCode(g.reason)) return null;
  const amount = positiveMoney(g.ccy ?? '', g.amount ?? '');
  const occurredAt = smsTimestamp(g.date ?? '', g.time ?? '', g.ampm, timeZone);
  if (!amount || occurredAt === null) return null;
  const merchantRaw = collapseSpaces(g.merchant ?? '');
  const reason = collapseSpaces(g.reason ?? '');
  return {
    type: 'declined',
    account: null,
    merchantRaw,
    merchant: normalizeMerchant(merchantRaw),
    amount,
    occurredAt,
    ...(reason === '' ? {} : { reason }),
  };
}

function cancelled(g: Groups): ComBankSms | null {
  if (holdsCode(g.merchant)) return null;
  const merchantPrefix = collapseSpaces(g.merchant ?? '').toUpperCase();
  if (merchantPrefix === '' || g.last4 === undefined) return null;
  return { type: 'cancelled', account: { kind: 'card_last4', value: g.last4 }, merchantPrefix };
}

function atmWithdrawal(g: Groups, timeZone: string): ComBankSms | null {
  if (holdsCode(g.location)) return null;
  const amount = positiveMoney(g.ccy ?? '', g.amount ?? '');
  const occurredAt = smsTimestamp(g.date ?? '', g.time ?? '', g.ampm, timeZone);
  if (!amount || occurredAt === null || g.last4 === undefined) return null;
  return {
    type: 'atm_withdrawal',
    account: { kind: 'card_last4', value: g.last4 },
    location: collapseSpaces(g.location ?? ''),
    amount,
    occurredAt,
    feeFolded: false,
  };
}

/** The credit SMS has a time but no date: take the receive date, or the day before if the time is later. */
/**
 * A credit's moment from its time alone: on the day it arrived, or the day before when that time is
 * later than the arrival (beyond two clocks' skew). Null when the arrival does not read.
 */
function creditMoment(
  clock: { hour: number; minute: number; second: number },
  receivedAt: string,
  timeZone: string,
): string | null {
  const receivedMs = parseIsoInstant(receivedAt);
  if (receivedMs === null) return null;
  const received = instantToLocal(receivedMs, timeZone);
  const receivedSeconds = received.hour * 3600 + received.minute * 60 + received.second;
  const creditSeconds = clock.hour * 3600 + clock.minute * 60 + clock.second;
  let date = { year: received.year, month: received.month, day: received.day };
  if (creditSeconds - receivedSeconds > CLOCK_SKEW_SECONDS) {
    const [y, m, d] = addDays(isoDate(received.year, received.month, received.day), -1)
      .split('-')
      .map(Number);
    date = { year: y ?? 0, month: m ?? 0, day: d ?? 0 };
  }
  return localToIso({ ...date, ...clock }, timeZone);
}

function accountCredit(g: Groups, receivedAt: string, timeZone: string): ComBankSms | null {
  if (holdsCode(g.channel)) return null;
  const amount = positiveMoney(g.ccy ?? '', g.amount ?? '');
  const account = accountRefFromPrinted(g.acct ?? '');
  const clock = parseClock(g.time ?? '', g.ampm);
  const occurredAt = clock === null ? null : creditMoment(clock, receivedAt, timeZone);
  if (!amount || !account || occurredAt === null) return null;
  return {
    type: 'account_credit',
    account,
    amount,
    occurredAt,
    channel: collapseSpaces(g.channel ?? '').toUpperCase(),
  };
}

function parse(input: SmsInput): ComBankSms {
  if (isOtp(input.text)) return OTP;
  const text = cleanText(input.text);
  // ComBank stamps its alerts in Sri Lanka time, and dates a credit by when it arrived there.
  const timeZone = SRI_LANKA_TIME_ZONE;
  const purchase = PURCHASE.exec(text)?.groups;
  if (purchase) return cardPurchase(purchase, timeZone) ?? UNRECOGNISED;
  const decline = DECLINE.exec(text)?.groups;
  if (decline) return declined(decline, timeZone) ?? UNRECOGNISED;
  const cancel = CANCEL.exec(text)?.groups;
  if (cancel) return cancelled(cancel) ?? UNRECOGNISED;
  const atm = ATM.exec(text)?.groups;
  if (atm) return atmWithdrawal(atm, timeZone) ?? UNRECOGNISED;
  const credit = CREDIT.exec(text)?.groups;
  if (credit) return accountCredit(credit, input.receivedAt, timeZone) ?? UNRECOGNISED;
  return UNRECOGNISED;
}

/** How a purchase or a withdrawal opens: money out, its figure after "for". */
const OUT_OPENING = new RegExp(
  String.raw`^(?:dear\s+cardholder\s*,?\s*)?(?:purchase|(?:cash\s+)?withdrawal)\s+at\s+.{1,120}?\s+for\s+(?<ccy>${CCY})\s*(?<amount>\d[\d,]*\.\d{2})(?!\d)`,
  'iu',
);
/** How a credit opens: money in, to an account of any shape (one ComBank does not print names none). */
const IN_OPENING = new RegExp(
  String.raw`^credit\s+for\s+(?<ccy>${CCY})\s*(?<amount>\d[\d,]*\.\d{2})\s+to\s+(?:a\/?c\s+)?(?<acct>[\dx*]+)`,
  'iu',
);
const CREDITED_WHOLE = new RegExp(String.raw`^(?:${CREDITED})$`, 'iu');
/** A held credit's time, printed right after its account: 'at 23:58'. */
const CREDIT_TIME = new RegExp(String.raw`^\s*at\s+(?<time>${TIME})${MERIDIEM}`, 'iu');
/** How a cancellation opens, its card named: read even when the merchant is not. */
const CANCEL_OPENING = new RegExp(
  String.raw`^your\s+transaction\s+at\s+.{1,120}?\s+on\s+your\s+${CARD}\s+has\s+been\s+cancell?ed`,
  'iu',
);
/** The figure in the raw text, where it sits ('… for LKR 850.00', 'Credit for Rs. 5,000.00'). */
const RAW_FIGURE = /\bfor\s+(?<figure>(?<ccy>[a-z]{3}|rs\.?)\s*\d[\d,]*\.\d{2})(?!\d)/diu;
const CARD_NAMED = new RegExp(CARD, 'iu');
const STAMPS = new RegExp(WHEN, 'giu');
/** Where a held ComBank alert's own text ends: another ComBank alert, or a Sampath one, begins. */
const NEXT_ALERT =
  /(?<![a-z])(?:dear\s+cardholder|purchase\s+at|(?:cash\s+)?withdrawal\s+at|credit\s+for|your\s+card\s+was\s+declined|your\s+transaction\s+at)(?![a-z])/iu;
const OTHER_ALERTS = Object.values(SAMPATH_ALERT_SIGNATURES)
  .flat()
  .map((source) => new RegExp(source, 'iu'));

/**
 * A held alert's stamp, read in Sri Lanka where ComBank stamps it: a purchase's or withdrawal's is the
 * first date and time after its figure, where ComBank prints it ('… for LKR 850.00 on 17/11/26 02:34
 * PM'), so a date in text after the alert never wins; a credit's is its time after the account, on
 * the day it arrived (or the day before).
 */
function heldStamp(out: boolean, own: string, receivedAt: string): string | null {
  if (!out) {
    const g = CREDIT_TIME.exec(own)?.groups;
    const clock = g === undefined ? null : parseClock(g.time ?? '', g.ampm);
    return clock === null ? null : creditMoment(clock, receivedAt, SRI_LANKA_TIME_ZONE);
  }
  const read = [...own.matchAll(STAMPS)].map(({ groups }) =>
    smsTimestamp(groups?.date ?? '', groups?.time ?? '', groups?.ampm, SRI_LANKA_TIME_ZONE),
  );
  return read.find((moment) => moment !== null) ?? null;
}

/** The account an opening names: a purchase's or withdrawal's card, if printed; a credit's account. */
function openingAccount(out: boolean, own: string, acct: string | undefined): AccountRef | null {
  if (!out) return CREDITED_WHOLE.test(acct ?? '') ? accountRefFromPrinted(acct ?? '') : null;
  const card = CARD_NAMED.exec(own)?.groups?.last4;
  return card === undefined ? null : { kind: 'card_last4', value: card };
}

/** Where the opening's figure sits in the raw text, when it is money. */
function figureSpan(text: string): TextSpan | null {
  const raw = RAW_FIGURE.exec(text);
  const span = raw?.indices?.groups?.figure;
  return span !== undefined && isCurrencyWord(raw?.groups?.ccy ?? '')
    ? { start: span[0], end: span[1] }
    : null;
}

/**
 * The opening of a text that opens like a ComBank purchase, withdrawal or credit but does not read
 * whole (D-140): its amount, the card or account it names (none, if it prints none), which way the
 * money went, its stamp within its own text, and where its figure sits. A decline or a cancellation
 * moved no money: nothing to ask. Never throws.
 */
export function readComBankOpening(input: SmsInput): SmsOpening | null {
  try {
    const t = cleanText(input.text);
    const out = OUT_OPENING.exec(t);
    const opening = out ?? IN_OPENING.exec(t);
    const g = opening?.groups;
    if (!opening || !g) return null;
    const amount = figureMoney(g.ccy ?? '', g.amount ?? '');
    if (!amount) return null;
    const own = ownText(t.slice(opening[0].length), [NEXT_ALERT, ...OTHER_ALERTS]);
    const stamp = heldStamp(out !== null, own, input.receivedAt);
    return {
      amount,
      account: openingAccount(out !== null, own, g.acct),
      direction: out ? 'out' : 'in',
      occurredAt: dayToAsk(stamp, input.receivedAt),
      stamp,
      figure: figureSpan(input.text),
    };
  } catch {
    return null;
  }
}

/**
 * The card a cancellation names when the rest does not read whole (a number in its merchant): its
 * merchant is not trusted, so the question asks which purchase on that card was cancelled (D-140).
 * Null for a cancel that reads, or a text that is no cancellation. Never throws.
 */
export function readComBankUnreadCancel(input: SmsInput): AccountRef | null {
  try {
    if (parse(input).type !== 'unrecognised') return null;
    const last4 = CANCEL_OPENING.exec(cleanText(input.text))?.groups?.last4;
    return last4 === undefined ? null : { kind: 'card_last4', value: last4 };
  } catch {
    return null;
  }
}

/** Parses one ComBank SMS. Never throws. */
export function parseComBankSms(input: SmsInput): ComBankSms {
  try {
    return parse(input);
  } catch {
    // Parsers are total (ARCHITECTURE.md §4): an unexpected failure is just an unrecognised SMS.
    return UNRECOGNISED;
  }
}
