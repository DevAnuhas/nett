/**
 * Why an import was held (statement imports, ARCHITECTURE.md §5.2). Split out of contracts.ts only
 * to keep that file under the line limit; contracts.ts exports every name.
 */
import type { FormatCheck } from '@nett/core/formats/checks.ts';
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
  /**
   * The file does not say which account it is for (a learned layout without an account number):
   * import it again with the account chosen. Installed iPhone builds decode it as unknown and show
   * `message`.
   */
  | { kind: 'account_not_named'; message: string }
  | { kind: 'currency_mismatch'; message: string }
  | { kind: 'before_track_from'; message: string; trackFrom: string; lastRowDate: string } // ends before profiles.track_from
  /**
   * A file read by a learned template (docs/learned-formats.md §4) failed a check: `check` names the
   * rule, `line` the file's row when there is one. A running-balance or closing failure also fills
   * the import's `selfCheck` (row, expected, printed, difference). Installed iPhone builds decode an
   * unknown kind and show `message`.
   */
  | { kind: 'format_check_failed'; message: string; check: FormatCheck; line: number | null }
  | { kind: 'bank_feed_overlap'; message: string }
  /** status 'failed': the file is not a statement any registered bank plug-in can read. */
  | { kind: 'unsupported'; message: string };
