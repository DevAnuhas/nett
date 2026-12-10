/**
 * ComBank's alert signatures, in a module of their own so another bank's parser can tell where a
 * ComBank alert begins (a held alert's own text ends there, D-139) without importing this parser.
 */
import type { SmsAlertSignatures } from '../../../types.ts';

/**
 * The text every ComBank alert template always contains, one signature per alert type: the iPhone
 * Shortcut sends a message only when one matches (ICU/JavaScript subset, parsers/shortcut.ts).
 * `parseComBankSms` (sms.ts) can only return these types, so a new template needs its signature here.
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
