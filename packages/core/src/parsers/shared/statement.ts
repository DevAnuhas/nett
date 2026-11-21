/** Pieces shared by statement parsers. Pure, never throw. */
import type { Minor, StatementParseResult, StatementRow } from '../../types.ts';

/** Larger files are refused before parsing (bank exports are a few hundred KB at most). */
export const MAX_STATEMENT_BYTES = 10 * 1024 * 1024;

export function fail(error: string, detail?: string): StatementParseResult {
  return detail === undefined ? { ok: false, error } : { ok: false, error, detail };
}

/** ZIP container (XLSX, ODS): 'PK\x03\x04'. */
export function isZip(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 80 && bytes[1] === 75 && bytes[2] === 3 && bytes[3] === 4;
}

/** First and last transaction date (rows may be out of order within a day or across value dates). */
export function periodOf(rows: readonly StatementRow[]): { periodStart: string; periodEnd: string } {
  const dates = rows.map((r) => r.txnDate).toSorted();
  return { periodStart: dates[0] ?? '', periodEnd: dates.at(-1) ?? '' };
}

/** Opening derived from the first row: its printed balance minus its amount. */
export function derivedOpening(rows: readonly StatementRow[]): Minor | null {
  const [first] = rows;
  return first?.balance === null || first?.balance === undefined ? null : first.balance - first.amount;
}

/** Closing derived from the last row's printed balance. */
export function derivedClosing(rows: readonly StatementRow[]): Minor | null {
  const last = rows.at(-1);
  return last?.balance ?? null;
}

export function errorDetail(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
