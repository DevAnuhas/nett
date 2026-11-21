/**
 * Account aliases: the identifiers SMS and statements use to name a place (§5.1 step 4, §5.2
 * step 2). Stored normalised so routing is an exact lookup: card '•••• 1234' → '1234', Sampath
 * 'AC **0001' → '0001', account '8000-0000 01' → '8000000001', payee 'a  sample' → 'A SAMPLE'.
 */
import { normalizePattern } from '@nett/core/planning/index.ts';
import type { AccountKind } from '@nett/core/types.ts';
import { NettError } from '../errors.ts';
import type { ALIAS_KINDS } from './validate.ts';

export type AliasKind = (typeof ALIAS_KINDS)[number];

/** Which places may carry which alias. */
const ALLOWED: Record<AliasKind, readonly AccountKind[]> = {
  card_last4: ['bank', 'credit_card'],
  account_suffix: ['bank', 'credit_card'],
  account_number: ['bank', 'credit_card'],
  payee_pattern: ['person', 'bank', 'credit_card', 'wallet', 'investment'],
};

export function aliasAllowedOn(kind: AliasKind, placeKind: AccountKind): boolean {
  return ALLOWED[kind].includes(placeKind);
}

function digitsOnly(value: string): string {
  return value.replaceAll(/\D/gu, '');
}

/** Normalises an alias value or throws invalid_input with what was expected. */
export function normalizeAlias(kind: AliasKind, value: string): string {
  switch (kind) {
    case 'card_last4': {
      const digits = digitsOnly(value);
      if (digits.length !== 4) {
        throw new NettError('invalid_input', 'A card alias is the last 4 digits of the card, e.g. 1234');
      }
      return digits;
    }
    case 'account_suffix': {
      const digits = digitsOnly(value);
      if (digits.length < 3 || digits.length > 6) {
        throw new NettError('invalid_input', 'An account suffix is the 3-6 digits the SMS shows, e.g. 0001');
      }
      return digits;
    }
    case 'account_number': {
      const compact = value.toUpperCase().replaceAll(/[\s-]/gu, '');
      if (!/^[A-Z0-9]{6,20}$/u.test(compact)) {
        throw new NettError('invalid_input', 'An account number is 6-20 letters or digits');
      }
      return compact;
    }
    case 'payee_pattern': {
      const text = normalizePattern(value);
      if (text.length < 2 || text.length > 80) {
        throw new NettError(
          'invalid_input',
          'A payee pattern is 2-80 characters of the statement description',
        );
      }
      return text;
    }
    default: {
      throw new NettError('invalid_input', `Unknown alias kind: ${String(kind)}`);
    }
  }
}

const DESCRIBE: Record<AliasKind, (value: string) => string> = {
  card_last4: (value) => `card ending ${value}`,
  account_suffix: (value) => `account ending ${value}`,
  account_number: (value) => `account number ending ${value.slice(-4)}`,
  payee_pattern: (value) => `payee "${value}"`,
};

/** How an alias is described in messages: 'card ending 1234' (never a full account number). */
export function describeAlias(kind: AliasKind, value: string): string {
  return DESCRIBE[kind](value);
}

/**
 * Display mask for an account/card number: never keep more than the last 4 digits. '•••• 0001'
 * stays; a full number such as '8000000001' becomes '•••• 0001'.
 */
export function maskNumber(value: string): string {
  const digits = digitsOnly(value);
  if (digits.length <= 4) return value.trim();
  return `•••• ${digits.slice(-4)}`;
}
