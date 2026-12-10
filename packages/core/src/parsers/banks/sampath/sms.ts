/**
 * Sampath Bank SMS alerts (sender SAMPATHTXN). Only debits have been observed:
 *
 *   LKR 500.00 debited from AC **0001 via POS at SAMPLE CAFE 40000001
 *   26/11/2026 14:14:01
 *   To Inq Call 0112303050
 *   Get protected -Do not Share OTP
 *
 * Channels: 'via POS at <merchant> <terminal>', 'for eCom <merchant> <ref>', 'via ATM at
 * <location>' (amount includes the ATM fee), 'for Funds...' (transfer out). Anything else,
 * including credits, is unrecognised: the statement brings those in.
 *
 * The whole alert is read or none of it (D-139): every number has its place (the 8-digit terminal
 * id or reference, the account, the date and time, the inquiry number), no name holds a run of 4 to
 * 8 digits, and only the inquiry line and the do-not-share footer may follow the time. A text that
 * opens like an alert but reads no further gives its opening (`readSampathOpening`) to be held and
 * asked: a number out of place could be a one-time code.
 */
import type {
  AccountRef,
  Money,
  ParsedSms,
  SmsAlertSignatures,
  SmsInput,
  SmsOpening,
} from '../../../types.ts';
import { isKnownCurrency } from '../../../money.ts';
import { normalizeMerchant } from '../../merchant.ts';
import { isOtp } from '../../otp.ts';
import { resolveTimeZone } from '../../shared/dates.ts';
import { holdsCodeRun } from '../../shared/digits.ts';
import {
  MAX_CLOCK_SKEW_MS,
  OTP,
  UNRECOGNISED,
  accountRefFromPrinted,
  positiveMoney,
  smsTimestamp,
} from '../../shared/sms.ts';
import { cleanText, collapseSpaces } from '../../shared/text.ts';
import { COMBANK_ALERT_SIGNATURES } from '../combank/sms.ts';

/** The figure and the account every alert opens with: 'LKR 500.00 debited from AC **0001'. */
const HEAD = String.raw`(?<ccy>[a-z]{3}|rs\.?)\s*(?<amount>\d[\d,]*\.\d{2})`;
/** The account as Sampath prints it: masked to its last four ('**0001'), or its 12 digits. */
const ACCOUNT = String.raw`(?:ac|a\/c)\s*(?<acct>[*x]+\d{4}|\d{12})`;
/** The date and time, then only the bank's inquiry line and its footer, to the end of the text. */
const STAMP_TO_END = String.raw`(?<date>\d{1,2}\/\d{1,2}\/\d{4})\s+(?<time>\d{1,2}:\d{2}(?::\d{2})?)(?:\s+to\s+inq\s+call\s+0\d{9})?(?:\s+get\s+protected\s*-?\s*do\s*not\s+share\s+otp)?\s*$`;
const DEBIT = new RegExp(
  String.raw`^${HEAD}\s+debited\s+from\s+${ACCOUNT}\s+(?<detail>.+?)\s+${STAMP_TO_END}`,
  'iu',
);
/** How an alert opens, read on its own when the rest does not read: money out, or in. */
const OPENING = new RegExp(
  String.raw`^${HEAD}\s+(?<way>debited\s+from|credited\s+to)\s+${ACCOUNT}(?!\d)`,
  'iu',
);
/** The opening's figure at the very start of the raw text, the one part of it kept unmasked. */
const RAW_FIGURE = /^(?<ccy>[a-z]{3}|rs\.?)\s*\d[\d,]*\.\d{2}/iu;
const RUPEES = /^rs\.?$/iu;
/**
 * A date and time standing on their own, as Sampath prints its stamp ('26/11/2026 14:14:01', or with
 * a two-digit year): never part of a longer run of digits and slashes ('2026/11/25').
 */
const STAMP =
  /(?<![\d/])(?<date>\d{1,2}\/\d{1,2}\/(?:\d{4}|\d{2}))(?![\d/])\s+(?<time>\d{1,2}:\d{2}(?::\d{2})?)(?![\d:])/gu;
/** Where Sampath stamps its alerts: a stamp's day is its day in Sri Lanka, whoever reads it. */
const BANK_TIME_ZONE = 'Asia/Colombo';
/** A merchant's name, then its 8-digit terminal id or reference, if printed. */
const NAMED_ID = /^(?<name>.+?)(?:\s+(?<id>\d{8}))?$/u;
const POS = /^via\s+pos\s+at\s+(?<merchant>.+)$/iu;
const ECOM = /^for\s+e-?com\s+(?<merchant>.+)$/iu;
const ATM = /^via\s+atm\s+at\s+(?<location>.+)$/iu;
const FUNDS = /^for\s+funds?\b\s*(?:transfer|trf|tfr)?\b\s*(?:to\s+)?(?<reference>.*)$/iu;

/** 'LKR 500.00 debited from AC **0001 ', the head of every Sampath alert. */
const DEBITED = String.raw`(rs\.?|[a-z]{3})\s*[0-9][0-9,]*(\.[0-9]+)?\s+debited\s+from\s+a/?c\s*[*x]*[0-9]{3,}\s+`;
/** The rest of the line, then the date and time the alert always ends with. */
const STAMPED = String.raw`.{0,120}?\s+[0-9]{1,2}/[0-9]{1,2}/[0-9]{4}\s+[0-9]{1,2}:[0-9]{2}`;

/**
 * The text every alert template above always contains, one signature per alert type: the iPhone
 * Shortcut sends a message only when one matches (ICU/JavaScript subset, parsers/shortcut.ts).
 * `parseSampathSms` can only return these types, so a new template needs its signature here.
 */
export const SAMPATH_ALERT_SIGNATURES = {
  card_purchase: [String.raw`${DEBITED}(via\s+pos\s+at|for\s+e-?com)\s${STAMPED}`],
  atm_withdrawal: [String.raw`${DEBITED}via\s+atm\s+at\s${STAMPED}`],
  transfer_out: [String.raw`${DEBITED}for\s+funds?\b${STAMPED}`],
} as const satisfies SmsAlertSignatures;

/** What this parser returns: one of its signed alert types, an OTP or unrecognised. */
type SampathSms =
  | Extract<ParsedSms, { type: keyof typeof SAMPATH_ALERT_SIGNATURES }>
  | typeof OTP
  | typeof UNRECOGNISED;

interface Debit {
  account: AccountRef;
  amount: Money;
  occurredAt: string;
}

/** A merchant's name with no run of 4 to 8 digits, its 8-digit id apart. */
function isNamed(text: string): boolean {
  const name = NAMED_ID.exec(text)?.groups?.name ?? text;
  return !holdsCodeRun(name);
}

function fromDetail(detail: string, d: Debit): SampathSms {
  const pos = POS.exec(detail)?.groups?.merchant;
  const ecom = ECOM.exec(detail)?.groups?.merchant;
  const purchase = pos ?? ecom;
  if (purchase !== undefined) {
    if (!isNamed(purchase)) return UNRECOGNISED;
    const merchantRaw = collapseSpaces(purchase);
    return {
      type: 'card_purchase',
      account: d.account,
      merchantRaw,
      merchant: normalizeMerchant(merchantRaw),
      amount: d.amount,
      occurredAt: d.occurredAt,
      channel: pos === undefined ? 'ecom' : 'pos',
    };
  }
  const location = ATM.exec(detail)?.groups?.location;
  if (location !== undefined) {
    if (holdsCodeRun(location)) return UNRECOGNISED;
    return {
      type: 'atm_withdrawal',
      account: d.account,
      location: collapseSpaces(location),
      amount: d.amount,
      occurredAt: d.occurredAt,
      feeFolded: true,
    };
  }
  const funds = FUNDS.exec(detail)?.groups;
  if (funds) {
    const reference = collapseSpaces(funds.reference ?? '');
    if (holdsCodeRun(reference)) return UNRECOGNISED;
    return {
      type: 'transfer_out',
      account: d.account,
      amount: d.amount,
      occurredAt: d.occurredAt,
      ...(reference === '' ? {} : { reference }),
    };
  }
  return UNRECOGNISED;
}

/** A currency Sampath could print ('LKR', 'USD', 'Rs.'), never letters that only look like one ('REF'). */
function isCurrencyWord(word: string): boolean {
  return RUPEES.test(word) || isKnownCurrency(word.toUpperCase());
}

function money(currency: string, amount: string): Money | null {
  return isCurrencyWord(currency) ? positiveMoney(currency, amount) : null;
}

/**
 * Where a held alert's own text ends: this alert's inquiry line or footer, which Sampath prints after
 * its stamp, or the opening of another Sampath alert pasted after it. Glued to what comes before
 * ('…14:14:01To Inq Call', '…000000LKR 7,250.00 debited') still ends it: no letter may come right
 * before or after the words, but a digit may.
 */
const ALERT_END =
  /(?<![a-z])(?:to\s+inq\s+call|get\s+protected)(?![a-z])|(?<![a-z])(?:[a-z]{3}|rs\.?)\s*\d[\d,]*\.\d{2}\s+(?:debited\s+from|credited\s+to)(?![a-z])/iu;
/** Where another bank's alert, pasted after this one, begins: its own alert signatures (ComBank's). */
const OTHER_ALERTS = Object.values(COMBANK_ALERT_SIGNATURES)
  .flat()
  .map((source) => new RegExp(source, 'iu'));

/** The index where the held alert's own text ends, or the text's length. */
function alertEnd(afterOpening: string): number {
  const ends = [ALERT_END, ...OTHER_ALERTS].map((re) => afterOpening.search(re)).filter((at) => at !== -1);
  return Math.min(afterOpening.length, ...ends);
}

/**
 * The moment an alert stamps, read in Sri Lanka where Sampath stamps it: the last date and time that
 * reads within the alert's own text, since Sampath prints its stamp after the alert (a date in a
 * merchant's name, or one that is no date, never wins over it; a date after the stamp, in a second
 * alert or past the footer, is not this alert's). However old a stamp is, it stands: an old alert
 * shared again is asked for the day it was stamped.
 */
function lastStamp(afterOpening: string): string | null {
  const own = afterOpening.slice(0, alertEnd(afterOpening));
  const read = [...own.matchAll(STAMP)].map(({ groups }) =>
    smsTimestamp(groups?.date ?? '', groups?.time ?? '', undefined, BANK_TIME_ZONE),
  );
  return read.findLast((moment) => moment !== null) ?? null;
}

/** A stamp more than two clocks' skew after the text arrived is no day to ask with: the arrival's is. */
function dayToAsk(stamp: string | null, input: SmsInput): string | null {
  if (stamp === null) return null;
  return Date.parse(stamp) > Date.parse(input.receivedAt) + MAX_CLOCK_SKEW_MS ? null : stamp;
}

function parse(input: SmsInput): SampathSms {
  if (isOtp(input.text)) return OTP;
  const g = DEBIT.exec(cleanText(input.text))?.groups;
  if (!g) return UNRECOGNISED;
  const amount = money(g.ccy ?? '', g.amount ?? '');
  const account = accountRefFromPrinted(g.acct ?? '');
  const occurredAt = smsTimestamp(g.date ?? '', g.time ?? '', undefined, resolveTimeZone(input.timeZone));
  if (!amount || !account || occurredAt === null) return UNRECOGNISED;
  return fromDetail(collapseSpaces(g.detail ?? ''), { account, amount, occurredAt });
}

/**
 * The opening of a text that opens like a Sampath alert but does not read as one: its amount, its
 * account, which way the money went, and the day it stamps, if a real one reads. Never throws.
 */
export function readSampathOpening(input: SmsInput): SmsOpening | null {
  try {
    const t = cleanText(input.text);
    const opening = OPENING.exec(t);
    const g = opening?.groups;
    if (!opening || !g) return null;
    const amount = money(g.ccy ?? '', g.amount ?? '');
    const account = accountRefFromPrinted(g.acct ?? '');
    if (!amount || !account) return null;
    const stamp = lastStamp(t.slice(opening[0].length));
    const direction = /^debited/iu.test(g.way ?? '') ? 'out' : 'in';
    const figure = RAW_FIGURE.exec(input.text);
    const kept = figure !== null && isCurrencyWord(figure.groups?.ccy ?? '') ? figure[0].length : 0;
    return { amount, account, direction, occurredAt: dayToAsk(stamp, input), stamp, kept };
  } catch {
    return null;
  }
}

/** Parses one Sampath SMS. Never throws. */
export function parseSampathSms(input: SmsInput): SampathSms {
  try {
    return parse(input);
  } catch {
    // Parsers are total (ARCHITECTURE.md §4): an unexpected failure is just an unrecognised SMS.
    return UNRECOGNISED;
  }
}
