/** Turns an account's verification state into the chips the UI shows ("Verified to 30 Nov"). */
import type { AccountVerification } from '@nett/server/contracts.ts';
import { formatShortDate } from './dates.ts';

export type VerificationChipKind = 'verified' | 'estimated' | 'unverified';

export interface VerificationChip {
  kind: VerificationChipKind;
  label: string;
}

export function verificationChips(v: AccountVerification | null, today: string): VerificationChip[] {
  if (v === null) return [];
  const chips: VerificationChip[] = [
    v.verifiedAsOf === null
      ? { kind: 'unverified', label: 'No statement yet' }
      : { kind: 'verified', label: `Verified to ${formatShortDate(v.verifiedAsOf, today)}` },
  ];
  // Known only from SMS: the movement line says since when, so a second date would repeat it.
  if (v.pendingCount > 0 && v.balanceKnown) {
    chips.push({
      kind: 'estimated',
      label:
        v.estimatedSince === null
          ? `${v.pendingCount} ${v.pendingCount === 1 ? 'estimate' : 'estimates'}`
          : `Estimated since ${formatShortDate(v.estimatedSince, today)}`,
    });
  }
  return chips;
}
