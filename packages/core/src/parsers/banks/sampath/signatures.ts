/**
 * Sampath's alert signatures, in a module of their own so another bank's parser can tell where a
 * Sampath alert begins (a held alert's own text ends there) without importing this parser.
 */
import type { SmsAlertSignatures } from '../../../types.ts';

/** 'LKR 500.00 debited from AC **0001 ', the head of every Sampath alert. */
const DEBITED = String.raw`(rs\.?|[a-z]{3})\s*[0-9][0-9,]*(\.[0-9]+)?\s+debited\s+from\s+a/?c\s*[*x]*[0-9]{3,}\s+`;
/** The rest of the line, then the date and time the alert always ends with. */
const STAMPED = String.raw`.{0,120}?\s+[0-9]{1,2}/[0-9]{1,2}/[0-9]{4}\s+[0-9]{1,2}:[0-9]{2}`;

/**
 * The text every Sampath alert template always contains, one signature per alert type: the iPhone
 * Shortcut sends a message only when one matches (ICU/JavaScript subset, parsers/shortcut.ts).
 * `parseSampathSms` (sms.ts) can only return these types, so a new template needs its signature here.
 */
export const SAMPATH_ALERT_SIGNATURES = {
  card_purchase: [String.raw`${DEBITED}(via\s+pos\s+at|for\s+e-?com)\s${STAMPED}`],
  atm_withdrawal: [String.raw`${DEBITED}via\s+atm\s+at\s${STAMPED}`],
  transfer_out: [String.raw`${DEBITED}for\s+funds?\b${STAMPED}`],
} as const satisfies SmsAlertSignatures;
