/**
 * Synthetic Sampath SMS: the sample from docs/bank-formats.md verbatim and builders for every
 * debit template. Used by parser tests and the scenario generator. Synthetic data only.
 */
import type { Currency, Minor } from '../../../../types.ts';
import type { LocalDateTime } from '../../../shared/dates.ts';
import { smsAmount } from '../../combank/fixtures/sms.ts';

export const SAMPATH_SENDER = 'SAMPATHTXN';
export const SAMPATH_FOOTER = 'To Inq Call 0112303050\nGet protected -Do not Share OTP';

export const SAMPATH_SAMPLES = {
  pos: `LKR 500.00 debited from AC **0001 via POS at SAMPLE CAFE 40000001\n26/11/2026 14:14:01\n${SAMPATH_FOOTER}`,
  ecom: `LKR 300.00 debited from AC **0001 for eCom PAYPAL 99999999\n12/11/2026 10:31:44\n${SAMPATH_FOOTER}`,
  atm: `LKR 5,030.00 debited from AC **0001 via ATM at SAMPLE BANK ATM MAHARAGAMA\n22/11/2026 18:10:05\n${SAMPATH_FOOTER}`,
  funds: `LKR 15,000.00 debited from AC **0001 for Funds Transfer\n05/11/2026 09:00:12\n${SAMPATH_FOOTER}`,
  truncated: `LKR 3,245.60 debited from AC **0001 via POS at SAMPLE STORE - NUGEGOD 40000003\n14/11/2026 19:22:47\n${SAMPATH_FOOTER}`,
} as const;

export type SampathDebit =
  | { kind: 'pos'; merchant: string; terminal: string }
  | { kind: 'ecom'; merchant: string; ref: string }
  | { kind: 'atm'; location: string }
  | { kind: 'funds'; note?: string };

function two(n: number): string {
  return String(n).padStart(2, '0');
}

/** '26/11/2026 14:14:01' */
export function sampathSmsDateTime(at: LocalDateTime): string {
  return `${two(at.day)}/${two(at.month)}/${at.year} ${two(at.hour)}:${two(at.minute)}:${two(at.second)}`;
}

function detail(debit: SampathDebit): string {
  switch (debit.kind) {
    case 'pos': {
      return `via POS at ${debit.merchant} ${debit.terminal}`;
    }
    case 'ecom': {
      return `for eCom ${debit.merchant} ${debit.ref}`;
    }
    case 'atm': {
      return `via ATM at ${debit.location}`;
    }
    case 'funds': {
      return debit.note === undefined ? 'for Funds Transfer' : `for Funds Transfer ${debit.note}`;
    }
    default: {
      return debit satisfies never;
    }
  }
}

export function sampathDebitSms(s: {
  amount: Minor; // positive
  currency?: Currency;
  suffix?: string; // 'AC **0001'
  at: LocalDateTime;
  debit: SampathDebit;
}): string {
  const currency = s.currency ?? 'LKR';
  const head = `${currency} ${smsAmount(s.amount, currency)} debited from AC **${s.suffix ?? '0001'} ${detail(s.debit)}`;
  return `${head}\n${sampathSmsDateTime(s.at)}\n${SAMPATH_FOOTER}`;
}
