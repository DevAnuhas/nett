/**
 * Why an import was held (statement imports, ARCHITECTURE.md §5.2). Split out of contracts.ts only
 * to keep that file under the line limit; contracts.ts exports every name.
 */
import type { Money } from '@nett/core/types.ts';

export type HeldReason =
  | { kind: 'self_check_failed'; message: string } // file does not add up with itself
  | {
      kind: 'opening_mismatch'; // gap between statements / prior data
      message: string;
      statementOpening: Money;
      ledgerVerifiedBalance: Money;
      ledgerVerifiedAsOf: string;
      difference: Money;
    }
  | {
      kind: 'closing_mismatch';
      message: string;
      statementClosing: Money;
      ledgerClosing: Money;
      difference: Money;
      suspects: string[];
    }
  | { kind: 'older_than_verified'; message: string; verifiedAsOf: string; lastRowDate: string }
  | { kind: 'unknown_account'; message: string; accountRef: string }
  | { kind: 'currency_mismatch'; message: string }
  | { kind: 'before_track_from'; message: string; trackFrom: string; lastRowDate: string } // ends before profiles.track_from
  | { kind: 'bank_feed_overlap'; message: string }
  /** status 'failed': the file is not a statement any registered bank plug-in can read. */
  | { kind: 'unsupported'; message: string };
