/**
 * A synthetic bank plug-in for engine DB tests (the real ComBank/Sampath plug-ins are tested in
 * core). Formats are deliberately trivial so tests read clearly:
 *
 * SMS:   'type=purchase;card=1234;amount=850.00;ccy=LKR;merchant=SAMPLE CAFE;at=2026-11-17T14:34:00+05:30'
 * File:  'TESTBANK STATEMENT\naccount=...\ncurrency=LKR\nperiod=2026-11-01..2026-11-30\nopening=...\n'
 *        then one row per line: 'txnDate|valueDate|description|amount|balance' (minor units).
 */
import { normalizeMerchant } from '@nett/core/parsers/index.ts';
import type {
  BankParser,
  ParsedSms,
  RowClass,
  StatementParseResult,
  StatementRow,
} from '@nett/core/types.ts';

function fields(text: string): Map<string, string> {
  return new Map(
    text.split(';').flatMap((part) => {
      const i = part.indexOf('=');
      return i === -1 ? [] : [[part.slice(0, i).trim(), part.slice(i + 1).trim()] as const];
    }),
  );
}

function minor(text: string | undefined): number {
  const [int = '0', frac = ''] = (text ?? '0').replaceAll(',', '').split('.');
  return Number(int) * 100 + Number(frac.padEnd(2, '0').slice(0, 2));
}

function parseSms(input: { text: string; receivedAt: string }): ParsedSms {
  const f = fields(input.text);
  const amount = { minor: minor(f.get('amount')), currency: f.get('ccy') ?? 'LKR' };
  const at = f.get('at') ?? input.receivedAt;
  const card = f.get('card');
  const acct = f.get('acct');
  const account =
    card === undefined
      ? { kind: 'account_suffix' as const, value: acct ?? '0000' }
      : { kind: 'card_last4' as const, value: card };
  const merchantRaw = f.get('merchant') ?? '';
  switch (f.get('type') ?? '') {
    case 'purchase': {
      return {
        type: 'card_purchase',
        account,
        merchantRaw,
        merchant: normalizeMerchant(merchantRaw),
        amount,
        occurredAt: at,
        channel: 'card',
      };
    }
    case 'atm': {
      return {
        type: 'atm_withdrawal',
        account,
        location: f.get('location') ?? 'ATM',
        amount,
        occurredAt: at,
        feeFolded: f.get('folded') === 'yes',
      };
    }
    case 'credit': {
      return {
        type: 'account_credit',
        account,
        amount,
        occurredAt: at,
        channel: f.get('channel') ?? 'DIGITAL BANKING',
      };
    }
    case 'transfer': {
      const reference = f.get('ref');
      return reference === undefined
        ? { type: 'transfer_out', account, amount, occurredAt: at }
        : { type: 'transfer_out', account, amount, occurredAt: at, reference };
    }
    case 'declined': {
      return {
        type: 'declined',
        account: card === undefined ? null : account,
        merchantRaw,
        merchant: normalizeMerchant(merchantRaw),
        amount,
        occurredAt: at,
      };
    }
    case 'cancelled': {
      return { type: 'cancelled', account, merchantPrefix: merchantRaw };
    }
    default: {
      return { type: 'unrecognised' };
    }
  }
}

function header(lines: string[], key: string): string | undefined {
  return lines.find((l) => l.startsWith(`${key}=`))?.slice(key.length + 1);
}

function parseStatement(_fileName: string, bytes: Uint8Array): StatementParseResult {
  const text = new TextDecoder().decode(bytes);
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines[0] !== 'TESTBANK STATEMENT') return { ok: false, error: 'not a test statement' };
  const rowLines = lines.filter((l) => l.includes('|'));
  const rows: StatementRow[] = rowLines.map((l, seq) => {
    const [txnDate = '', valueDate = '', description = '', amount = '0', balance = ''] = l.split('|');
    return {
      seq,
      txnDate,
      valueDate: valueDate === '' ? null : valueDate,
      description,
      amount: Number(amount),
      balance: balance === '' ? null : Number(balance),
    };
  });
  const [periodStart = '', periodEnd = ''] = (header(lines, 'period') ?? '').split('..');
  const opening = Number(header(lines, 'opening') ?? '0');
  const closingText = header(lines, 'closing');
  const closing =
    closingText === undefined ? rows.reduce((s, r) => s + r.amount, opening) : Number(closingText);
  return {
    ok: true,
    statement: {
      bankCode: 'testbank',
      format: 'testbank-v1',
      account: { kind: 'account_number', value: header(lines, 'account') ?? '' },
      currency: header(lines, 'currency') ?? 'LKR',
      periodStart,
      periodEnd,
      opening,
      closing,
      openingDerived: false,
      closingDerived: closingText === undefined,
      rows,
    },
  };
}

function classifyRow(row: StatementRow): RowClass {
  const d = row.description.toUpperCase();
  const rest = (prefix: string): string => d.slice(prefix.length).trim();
  if (d.startsWith('FEE ')) {
    const payee = rest('FEE ');
    return payee.length > 0
      ? { kind: 'fee', label: 'FEE', relatedPayee: payee }
      : { kind: 'fee', label: 'FEE' };
  }
  if (d.startsWith('CHARGE')) return { kind: 'fee', label: d };
  if (d.startsWith('INTEREST')) return { kind: 'interest', label: d };
  if (d.startsWith('TAX CREDIT')) return { kind: 'tax', label: d, credit: true };
  if (d.startsWith('TAX')) return { kind: 'tax', label: d, credit: false };
  if (d.startsWith('ATM ')) return { kind: 'atm_withdrawal', location: rest('ATM ') };
  if (d.startsWith('DEPOSIT ')) return { kind: 'cash_deposit', location: rest('DEPOSIT ') };
  if (d.startsWith('REV ')) return { kind: 'reversal', merchant: normalizeMerchant(rest('REV ')) };
  if (d.startsWith('PAYPAL *')) {
    return { kind: 'wallet', wallet: 'PAYPAL', merchant: normalizeMerchant(rest('PAYPAL *')) };
  }
  if (d.startsWith('PURCHASE ')) {
    return { kind: 'card_purchase', merchant: normalizeMerchant(rest('PURCHASE ')), channel: 'pos' };
  }
  if (d.startsWith('TRANSFER ')) return { kind: 'transfer', counterparty: rest('TRANSFER ') };
  return { kind: 'unknown' };
}

export const testBank: BankParser = {
  bankCode: 'testbank',
  displayName: 'Test Bank',
  parserVersion: '1',
  smsSenders: ['TESTBANK'],
  smsAlertSignatures: {
    card_purchase: ['type=purchase;'],
    atm_withdrawal: ['type=atm;'],
    account_credit: ['type=credit;'],
    transfer_out: ['type=transfer;'],
    declined: ['type=declined;'],
    cancelled: ['type=cancelled;'],
  },
  feePatterns: [{ kind: 'atm_folded', dispenseUnitMinor: 10_000, knownFeeRemaindersMinor: [3000] }],
  postingWindowDays: { before: 1, after: 6 },
  parseSms,
  sniffStatement: (_name, bytes) => new TextDecoder().decode(bytes.slice(0, 18)) === 'TESTBANK STATEMENT',
  parseStatement,
  classifyRow,
};

export interface FileRow {
  date: string;
  desc: string;
  amount: number;
  valueDate?: string;
  /** Override the printed balance (to break the file on purpose). */
  balance?: number | null;
}

function printedBalance(override: number | null | undefined, running: number): string {
  if (override === undefined) return String(running);
  return override === null ? '' : String(override);
}

/** A self-consistent test statement file (balances computed from the opening). */
export function statementFile(opts: {
  account: string;
  opening: number;
  period: [string, string];
  rows: readonly FileRow[];
  currency?: string;
}): Uint8Array {
  let running = opts.opening;
  const body = opts.rows.map((r) => {
    running += r.amount;
    const balance = printedBalance(r.balance, running);
    return [r.date, r.valueDate ?? '', r.desc, String(r.amount), balance].join('|');
  });
  const text = [
    'TESTBANK STATEMENT',
    `account=${opts.account}`,
    `currency=${opts.currency ?? 'LKR'}`,
    `period=${opts.period[0]}..${opts.period[1]}`,
    `opening=${opts.opening}`,
    ...body,
  ].join('\n');
  return new TextEncoder().encode(text);
}

export function sms(parts: Record<string, string>): string {
  return Object.entries(parts)
    .map(([k, v]) => `${k}=${v}`)
    .join(';');
}
