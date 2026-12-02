/**
 * Bank parser lookup for the engine. Defaults to the core registry (PARSERS); tests may swap in
 * their own plug-ins with `swapParsersForTests` and must call the returned restore function.
 */
import { PARSERS } from '@nett/core/parsers/index.ts';
import type { BankParser } from '@nett/core/types.ts';

let override: readonly BankParser[] | null = null;

export function registeredParsers(): readonly BankParser[] {
  return override ?? PARSERS;
}

/** Test seam: replaces the registry until the returned function is called. */
export function swapParsersForTests(list: readonly BankParser[]): () => void {
  const previous = override;
  override = list;
  return () => {
    override = previous;
  };
}

export function parserByCode(bankCode: string | null): BankParser | null {
  if (bankCode === null) return null;
  return registeredParsers().find((p) => p.bankCode === bankCode) ?? null;
}

export function parserBySender(sender: string): BankParser | null {
  const s = sender.trim().toUpperCase();
  return registeredParsers().find((p) => p.smsSenders.some((x) => x.toUpperCase() === s)) ?? null;
}

export function detectStatement(fileName: string, bytes: Uint8Array): BankParser | null {
  return registeredParsers().find((p) => p.sniffStatement(fileName, bytes)) ?? null;
}

/** The plug-in's folded ATM fee convention, if any. */
export function atmFeeConvention(
  parser: BankParser | null,
): { dispenseUnitMinor: number; knownFeeRemaindersMinor: readonly number[] } | null {
  const pattern = parser?.feePatterns.find((p) => p.kind === 'atm_folded');
  return pattern
    ? {
        dispenseUnitMinor: pattern.dispenseUnitMinor,
        knownFeeRemaindersMinor: pattern.knownFeeRemaindersMinor,
      }
    : null;
}
