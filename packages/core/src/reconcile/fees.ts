/** Folded ATM fees (ARCHITECTURE.md §5.2 step 9). */
import type { Minor } from '../types.ts';
import type { PlanContext } from './types.ts';

export type FeeSplit =
  | { kind: 'none' } // no folded-fee convention, or no remainder
  | { kind: 'split'; feeMinor: Minor } // known or learned split_fee
  | { kind: 'no_fee' } // learned: the remainder is cash
  | { kind: 'ask'; remainderMinor: Minor }; // unknown remainder: all cash now + fee_pattern question

/** remainder = |amount| mod dispense unit; known/learned remainders decide, unknown ones ask once. */
export function foldedFee(amountMinor: Minor, fees: PlanContext['fees']): FeeSplit {
  const unit = fees.dispenseUnitMinor;
  if (unit === null || unit <= 0) return { kind: 'none' };
  const abs = Math.abs(amountMinor);
  const remainder = abs % unit;
  if (remainder === 0 || remainder >= abs) return { kind: 'none' };
  const learned = fees.learned.find((p) => p.remainderMinor === remainder);
  if (learned?.decision === 'split_fee') return { kind: 'split', feeMinor: remainder };
  if (learned?.decision === 'no_fee') return { kind: 'no_fee' };
  if (fees.knownRemaindersMinor.includes(remainder)) return { kind: 'split', feeMinor: remainder };
  return { kind: 'ask', remainderMinor: remainder };
}
