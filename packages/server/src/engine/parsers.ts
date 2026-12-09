/**
 * Bank parser lookup for the engine. Defaults to the core registry (PARSERS); tests may swap in
 * their own plug-ins with `swapParsersForTests` and must call the returned restore function.
 */
import { PARSERS } from '@nett/core/parsers/index.ts';
import { classifyLearnedRow } from '@nett/core/formats/classify.ts';
import type { BankParser } from '@nett/core/types.ts';
import { normalizeSender, UNKNOWN_SENDER } from '@nett/core/sender.ts';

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

/** The registered plug-in whose bank sends from this sender, in normalizeSender's one form (D-132). */
export function parserBySender(sender: string): BankParser | null {
  const s = normalizeSender(sender);
  if (s === UNKNOWN_SENDER) return null;
  return registeredParsers().find((p) => p.smsSenders.some((x) => normalizeSender(x) === s)) ?? null;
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

/**
 * The plug-in face of a learned template (ARCHITECTURE §4): what the import pipeline needs from a
 * parser once a template has read a file. A bank with a plug-in (a ComBank file in a layout its
 * plug-in doesn't read) keeps the plug-in's row classifier and fee conventions; any other bank
 * uses the conservative generic classifier.
 */
export const LEARNED_PARSER_VERSION = 'learned-1';

export function learnedParser(bankCode: string): BankParser {
  const plugin = parserByCode(bankCode);
  return {
    bankCode,
    displayName: plugin?.displayName ?? bankCode,
    parserVersion: LEARNED_PARSER_VERSION,
    smsSenders: [],
    smsAlertSignatures: {},
    feePatterns: plugin?.feePatterns ?? [],
    postingWindowDays: plugin?.postingWindowDays ?? { before: 1, after: 6 },
    parseSms: () => ({ type: 'unrecognised' }),
    sniffStatement: () => false,
    parseStatement: () => ({ ok: false, error: 'learned', detail: 'read by a learned template' }),
    classifyRow: plugin?.classifyRow ?? classifyLearnedRow,
  };
}

/** One form for every sender (core sender.ts), for the adapters that compare them. */
export { normalizeSender } from '@nett/core/sender.ts';
