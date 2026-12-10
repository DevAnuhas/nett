/**
 * Commercial Bank of Ceylon SMS alerts (sender COMBANK). Templates: docs/bank-formats.md "Bank A".
 * Total: unknown or malformed text is { type: 'unrecognised' }, OTPs are { type: 'otp' }.
 */
import type { ParsedSms, SmsAlertSignatures, SmsInput } from '../../../types.ts';
import { descriptorCountry, normalizeMerchant } from '../../merchant.ts';
import { isOtp } from '../../otp.ts';
import {
  addDays,
  instantToLocal,
  isoDate,
  localToIso,
  parseIsoInstant,
  resolveTimeZone,
} from '../../shared/dates.ts';
import {
  MAX_CLOCK_SKEW_MS,
  OTP,
  UNRECOGNISED,
  accountRefFromPrinted,
  parseClock,
  positiveMoney,
  smsTimestamp,
} from '../../shared/sms.ts';
import { cleanText, collapseSpaces } from '../../shared/text.ts';

const CCY = String.raw`[a-z]{3}|rs\.?`;
const AMOUNT = String.raw`\d[\d,]*(?:\.\d+)?`;
const DATE = String.raw`\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}`;
const TIME = String.raw`\d{1,2}[:.]\d{2}`;
const MERIDIEM = String.raw`(?:\s*(?<ampm>[ap])\.?\s*m\.?)?`;
const GREETING = String.raw`^(?:dear\s+cardholder\s*,?\s*)?`;
const CARD = String.raw`(?:(?:debit|credit)\s+)?card\s+ending\s+(?:with\s+)?#?\s*(?<last4>\d{4})(?!\d)`;
const WHEN = String.raw`on\s+(?<date>${DATE})\s+(?<time>${TIME})${MERIDIEM}`;

const PURCHASE = new RegExp(
  String.raw`${GREETING}purchase\s+at\s+(?<merchant>.+?)\s+for\s+(?<ccy>${CCY})\s*(?<amount>${AMOUNT})\s+${WHEN}\s+has\s+been\s+authori[sz]ed\s+on\s+your\s+${CARD}`,
  'iu',
);
const DECLINE = new RegExp(
  String.raw`${GREETING}your\s+card\s+was\s+declined(?:\s+due\s+to\s+(?<reason>[^.]+?))?\s*\.\s*the\s+attempted\s+transaction\s+amount\s+was\s+(?<ccy>${CCY})\s*(?<amount>${AMOUNT})\s+at\s+(?<merchant>.+?)\s+${WHEN}`,
  'iu',
);
const CANCEL = new RegExp(
  String.raw`^your\s+transaction\s+at\s+(?<merchant>.+?)\s+on\s+your\s+${CARD}\s+has\s+been\s+cancell?ed`,
  'iu',
);
const ATM = new RegExp(
  String.raw`${GREETING}(?:cash\s+)?withdrawal\s+at\s+(?<location>.+?)\s+for\s+(?<ccy>${CCY})\s*(?<amount>${AMOUNT})\s+${WHEN}\s+from\s+(?:your\s+)?${CARD}`,
  'iu',
);
const CREDIT = new RegExp(
  String.raw`^credit\s+for\s+(?<ccy>${CCY})\s*(?<amount>${AMOUNT})\s+to\s+(?:a\/?c\s+)?(?<acct>[\dx*]{4,})\s+at\s+(?<time>${TIME})${MERIDIEM}(?:\s+at\s+(?<channel>.+?))?\s*\.?$`,
  'iu',
);

/**
 * The text every alert template above always contains, one signature per alert type: the iPhone
 * Shortcut sends a message only when one matches (ICU/JavaScript subset, parsers/shortcut.ts).
 * `parseComBankSms` can only return these types, so a new template needs its signature here.
 */
/** Signature building blocks: each signature spans its whole template, not a fragment of it. */
const SIG_AMOUNT = String.raw`(rs\.?|[a-z]{3})\s*[0-9][0-9,]*(\.[0-9]+)?`;
const SIG_WHEN = String.raw`on\s+[0-9]{1,2}[/.-][0-9]{1,2}[/.-][0-9]{2,4}\s+[0-9]{1,2}[:.][0-9]{2}(\s*[ap]\.?\s*m\.?)?`;
const SIG_CARD = String.raw`((debit|credit)\s+)?card\s+ending\s+(with\s+)?#?\s*[0-9]{4}`;
/** A merchant or ATM descriptor: one line, at most 120 characters. */
const SIG_NAME = String.raw`.{1,120}?`;

export const COMBANK_ALERT_SIGNATURES = {
  card_purchase: [
    String.raw`purchase\s+at\s${SIG_NAME}\s+for\s+${SIG_AMOUNT}\s+${SIG_WHEN}\s+has\s+been\s+authori[sz]ed\s+on\s+your\s+${SIG_CARD}`,
  ],
  declined: [
    String.raw`your\s+card\s+was\s+declined[^.]*\.\s*the\s+attempted\s+transaction\s+amount\s+was\s+${SIG_AMOUNT}\s+at\s${SIG_NAME}\s+${SIG_WHEN}`,
  ],
  cancelled: [
    String.raw`your\s+transaction\s+at\s${SIG_NAME}\s+on\s+your\s+${SIG_CARD}\s+has\s+been\s+cancell?ed`,
  ],
  atm_withdrawal: [
    String.raw`(cash\s+)?withdrawal\s+at\s${SIG_NAME}\s+for\s+${SIG_AMOUNT}\s+${SIG_WHEN}\s+from\s+(your\s+)?${SIG_CARD}`,
  ],
  account_credit: [
    String.raw`credit\s+for\s+${SIG_AMOUNT}\s+to\s+(a/?c\s+)?[0-9x*]{4,}\s+at\s+[0-9]{1,2}[:.][0-9]{2}`,
  ],
} as const satisfies SmsAlertSignatures;

/** What this parser returns: one of its signed alert types, an OTP or unrecognised. */
type ComBankSms =
  | Extract<ParsedSms, { type: keyof typeof COMBANK_ALERT_SIGNATURES }>
  | typeof OTP
  | typeof UNRECOGNISED;

/** A credit time more than this far after the receive time belongs to the previous day. */
const CLOCK_SKEW_SECONDS = MAX_CLOCK_SKEW_MS / 1000;

type Groups = Record<string, string | undefined>;

function cardPurchase(g: Groups, timeZone: string): ComBankSms | null {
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
  const merchantPrefix = collapseSpaces(g.merchant ?? '').toUpperCase();
  if (merchantPrefix === '' || g.last4 === undefined) return null;
  return { type: 'cancelled', account: { kind: 'card_last4', value: g.last4 }, merchantPrefix };
}

function atmWithdrawal(g: Groups, timeZone: string): ComBankSms | null {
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
function accountCredit(g: Groups, receivedAt: string, timeZone: string): ComBankSms | null {
  const amount = positiveMoney(g.ccy ?? '', g.amount ?? '');
  const account = accountRefFromPrinted(g.acct ?? '');
  const clock = parseClock(g.time ?? '', g.ampm);
  const receivedMs = parseIsoInstant(receivedAt);
  if (!amount || !account || !clock || receivedMs === null) return null;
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
  return {
    type: 'account_credit',
    account,
    amount,
    occurredAt: localToIso({ ...date, ...clock }, timeZone),
    channel: collapseSpaces(g.channel ?? '').toUpperCase(),
  };
}

function parse(input: SmsInput): ComBankSms {
  if (isOtp(input.text)) return OTP;
  const text = cleanText(input.text);
  const timeZone = resolveTimeZone(input.timeZone);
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

/** Parses one ComBank SMS. Never throws. */
export function parseComBankSms(input: SmsInput): ComBankSms {
  try {
    return parse(input);
  } catch {
    // Parsers are total (ARCHITECTURE.md §4): an unexpected failure is just an unrecognised SMS.
    return UNRECOGNISED;
  }
}
