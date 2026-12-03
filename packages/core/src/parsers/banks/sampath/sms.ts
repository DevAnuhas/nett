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
 */
import type { AccountRef, Money, ParsedSms, SmsAlertSignatures, SmsInput } from '../../../types.ts';
import { normalizeMerchant } from '../../merchant.ts';
import { isOtp } from '../../otp.ts';
import { resolveTimeZone } from '../../shared/dates.ts';
import { OTP, UNRECOGNISED, accountRefFromPrinted, positiveMoney, smsTimestamp } from '../../shared/sms.ts';
import { cleanText, collapseSpaces } from '../../shared/text.ts';

const DEBIT =
  /^(?<ccy>[a-z]{3}|rs\.?)\s*(?<amount>\d[\d,]*(?:\.\d+)?)\s+debited\s+from\s+(?:ac|a\/c)\s*(?<acct>[*x]*\d{3,})\s+(?<detail>.+?)\s+(?<date>\d{1,2}\/\d{1,2}\/\d{4})\s+(?<time>\d{1,2}:\d{2}(?::\d{2})?)(?:\s|$)/iu;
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

function fromDetail(detail: string, d: Debit): SampathSms {
  const pos = POS.exec(detail)?.groups?.merchant;
  const ecom = ECOM.exec(detail)?.groups?.merchant;
  const purchase = pos ?? ecom;
  if (purchase !== undefined) {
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

function parse(input: SmsInput): SampathSms {
  if (isOtp(input.text)) return OTP;
  const g = DEBIT.exec(cleanText(input.text))?.groups;
  if (!g) return UNRECOGNISED;
  const amount = positiveMoney(g.ccy ?? '', g.amount ?? '');
  const account = accountRefFromPrinted(g.acct ?? '');
  const occurredAt = smsTimestamp(g.date ?? '', g.time ?? '', undefined, resolveTimeZone(input.timeZone));
  if (!amount || !account || occurredAt === null) return UNRECOGNISED;
  return fromDetail(collapseSpaces(g.detail ?? ''), { account, amount, occurredAt });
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
