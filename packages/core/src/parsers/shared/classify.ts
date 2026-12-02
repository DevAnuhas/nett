/** Classification pieces shared by bank plug-ins. Pure, never throw. */
import type { RowClass } from '../../types.ts';
import { normalizeMerchant } from '../merchant.ts';

const PAYPAL = /^(?:PAYPAL\s*\*|PP\s*\*\s*\d{3,6})\s*\S/u;
const NUMERIC_REFERENCE = /^[A-Z0-9/-]*\d{6,}[A-Z0-9/-]*$/u;
const BARE_NAME = /^[A-Z][A-Z .'&-]*$/u;
const MAX_NAME_TOKENS = 6;

/** 'PAYPAL *X' / 'PP*1234X' -> wallet pass-through to merchant X; null otherwise. */
export function walletClass(descriptor: string): RowClass | null {
  return PAYPAL.test(descriptor)
    ? { kind: 'wallet', wallet: 'PAYPAL', merchant: normalizeMerchant(descriptor) }
    : null;
}

/** Card purchase or wallet purchase for a merchant descriptor; unknown when the descriptor is empty. */
export function purchaseClass(descriptor: string, channel: 'pos' | 'ecom' | 'card'): RowClass {
  if (descriptor.trim() === '') return { kind: 'unknown' };
  return (
    walletClass(descriptor) ?? { kind: 'card_purchase', merchant: normalizeMerchant(descriptor), channel }
  );
}

/** A bare payee name ('K PERERA') or a numeric reference ('100000000001'): a transfer. */
export function bareTransferClass(description: string): RowClass | null {
  if (NUMERIC_REFERENCE.test(description)) return { kind: 'transfer', counterparty: description };
  if (BARE_NAME.test(description) && description.split(' ').length <= MAX_NAME_TOKENS) {
    return { kind: 'transfer', counterparty: description };
  }
  return null;
}

/** True when the text has at least one letter or digit. */
export function hasWord(text: string): boolean {
  return /[\p{L}\p{N}]/u.test(text);
}
