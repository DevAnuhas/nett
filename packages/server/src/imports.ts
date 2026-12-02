/** Owner: engine builder. Statement import + reconciliation. ARCHITECTURE.md §5.2 */
import type { Ctx } from './db.ts';
import type { ImportResult, ImportStatementInput, ImportStatusView } from './contracts.ts';
import { notImplementedAsync } from './errors.ts';

/** Stores the original, self-checks, matches, creates, pairs, splits fees, checks the closing balance.
 *  All-or-nothing: a held import writes the original + a 'held' statement_imports row only. */
export async function importStatement(_ctx: Ctx, _input: ImportStatementInput): Promise<ImportResult> {
  return notImplementedAsync('importStatement');
}
export async function getImport(_ctx: Ctx, _importId: string): Promise<ImportResult> {
  return notImplementedAsync('getImport');
}
export async function getImportStatus(_ctx: Ctx, _opts?: { limit?: number }): Promise<ImportStatusView> {
  return notImplementedAsync('getImportStatus');
}
