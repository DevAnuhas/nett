/** Stub; implemented by the parsers builder. See parsers/index.ts for the contract. */
export function normalizeMerchant(raw: string): string {
  return raw.trim().toUpperCase().replaceAll(/\s+/gu, ' ');
}
