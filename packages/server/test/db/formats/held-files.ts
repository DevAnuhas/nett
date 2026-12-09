/**
 * Synthetic statement files that a learned-formats import holds to ask the person something, built
 * from core's recorded files (core formats/fixtures): the server's and the app API's tests of held
 * imports an answer took over (superseded-held.test.ts, app-api superseded-imports.test.ts).
 * Invented banks, merchants and numbers only.
 */
import { SAMPLE_BANK_CSV_DECEMBER, SIGNED_NEWEST_FIRST_CSV } from '@nett/core/formats/fixtures/statements.ts';

/**
 * SIGNED_NEWEST_FIRST_CSV with a newer row on top: the layout learned from SIGNED_NEWEST_FIRST_CSV
 * reads it, and it names no account (held `account_not_named` until the account is chosen). Another
 * merchant makes other bytes: another file.
 */
export function signedLater(merchant: string): string {
  return SIGNED_NEWEST_FIRST_CSV.replace(
    'Balance (LKR)\n',
    `Balance (LKR)\n20-Nov-2026;POS SAMPLE ${merchant};-500.00;47,000.00\n`,
  );
}

/**
 * December after the bank changed its dates to 2026-12-03: the layout learned from SAMPLE_BANK_CSV
 * no longer reads a date (held `unread_row`), and the same headings learned again read it.
 */
export const DECEMBER_ISO_DATES = SAMPLE_BANK_CSV_DECEMBER.replace(
  '01/12/2026 to 08/12/2026',
  '2026-12-01 to 2026-12-08',
)
  .replaceAll('03/12/2026', '2026-12-03')
  .replaceAll('07/12/2026', '2026-12-07');
