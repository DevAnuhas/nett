/**
 * Sampath Bank plug-in (bank code 'sampath', SMS sender SAMPATHTXN).
 * Formats: docs/bank-formats.md "Bank B". ATM withdrawals fold the fee into the amount
 * (5,030.00 for a 5,000.00 withdrawal): notes come in Rs 100 units, a Rs 30 remainder is the fee.
 */
import type { BankParser } from '../../../types.ts';
import { classifySampathRow } from './classify.ts';
import { SAMPATH_ALERT_SIGNATURES, parseSampathSms, readSampathOpening } from './sms.ts';
import { parseSampathStatement, sniffSampathStatement } from './statement.ts';

export const sampath: BankParser = {
  bankCode: 'sampath',
  displayName: 'Sampath Bank',
  parserVersion: '1.1.0',
  smsSenders: ['SAMPATHTXN'],
  smsAlertSignatures: SAMPATH_ALERT_SIGNATURES,
  feePatterns: [{ kind: 'atm_folded', dispenseUnitMinor: 10_000, knownFeeRemaindersMinor: [3000] }],
  // Debits were seen on the statement the same day as the SMS; the global window still applies.
  postingWindowDays: { before: 1, after: 6 },
  parseSms: parseSampathSms,
  readSmsOpening: readSampathOpening,
  sniffStatement: sniffSampathStatement,
  parseStatement: parseSampathStatement,
  classifyRow: classifySampathRow,
};
