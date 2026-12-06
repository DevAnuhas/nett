/** Turns an account's verification state into the chips the UI shows ("Verified to 30 Nov"). */
import type { AccountVerification } from '@nett/server/contracts.ts';
import { formatShortDate } from './dates.ts';
import { isStale } from './stale.ts';

export type VerificationChipKind = 'verified' | 'estimated' | 'unverified' | 'stale';

export interface VerificationChip {
  kind: VerificationChipKind;
  label: string;
}

export function verificationChips(v: AccountVerification | null, today: string): VerificationChip[] {
  if (v === null) return [];
  const chips: VerificationChip[] = [
    v.verifiedAsOf === null
      ? { kind: 'unverified', label: 'No statement yet' }
      : {
          // An old statement still verifies the past, but the figure has drifted since: amber.
          kind: isStale(v.verifiedAsOf, today) ? 'stale' : 'verified',
          label: `Verified to ${formatShortDate(v.verifiedAsOf, today)}`,
        },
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
