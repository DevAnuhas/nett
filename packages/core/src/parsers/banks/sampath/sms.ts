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
import type { AccountRef, Money, ParsedSms, SmsInput } from '../../../types.ts';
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

interface Debit {
  account: AccountRef;
  amount: Money;
  occurredAt: string;
}

function fromDetail(detail: string, d: Debit): ParsedSms {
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

function parse(input: SmsInput): ParsedSms {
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
export function parseSampathSms(input: SmsInput): ParsedSms {
  try {
    return parse(input);
  } catch {
    // Parsers are total (ARCHITECTURE.md §4): an unexpected failure is just an unrecognised SMS.
    return UNRECOGNISED;
  }
}
