/**
 * Commercial Bank of Ceylon plug-in (bank code 'combank', SMS sender COMBANK).
 * Formats: docs/bank-formats.md "Bank A". ATM fees are posted as their own statement row, so no
 * folded-fee patterns.
 */
import type { BankParser } from '../../../types.ts';
import { classifyComBankRow } from './classify.ts';
import {
  COMBANK_ALERT_SIGNATURES,
  parseComBankSms,
  readComBankOpening,
  readComBankUnreadCancel,
} from './sms.ts';
import { parseComBankStatement, sniffComBankStatement } from './statement.ts';

export const combank: BankParser = {
  bankCode: 'combank',
  displayName: 'Commercial Bank of Ceylon',
  parserVersion: '1.1.0',
  smsSenders: ['COMBANK'],
  smsAlertSignatures: COMBANK_ALERT_SIGNATURES,
  feePatterns: [],
  // Card purchases post 0-5 days after the SMS and the effective date can be a day earlier.
  postingWindowDays: { before: 1, after: 6 },
  parseSms: parseComBankSms,
  readSmsOpening: readComBankOpening,
  readUnreadCancel: readComBankUnreadCancel,
  sniffStatement: sniffComBankStatement,
  parseStatement: parseComBankStatement,
  classifyRow: classifyComBankRow,
};
