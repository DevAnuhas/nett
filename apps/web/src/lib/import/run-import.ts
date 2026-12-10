/**
 * The share-sheet route's import: a plain import, as it always was. The upload page goes through
 * the one upload entry instead (submit.ts), which can ask for a PDF's password or offer to learn a
 * layout; a share has no page to ask on, so it takes what it always took.
 */
import 'server-only';
import { imports } from '@nett/server';
import type { ImportResult } from '@nett/server/contracts.ts';
import { mutate } from '@/lib/data/mutate';
import type { ActionResult } from '@/lib/data/result';
import { checkStatementFile, mimeTypeFor } from './statement-file';

/** Dev fixture mode: what the server would have returned for this file name. */
export async function fixtureImport(fileName: string): Promise<ImportResult> {
  const f = await import('@/dev/fixtures');
  const name = fileName.toLowerCase();
  if (name.includes('held')) return f.importHeldRow;
  if (name.includes('gap')) return f.importHeldGap;
  if (name.includes('unknown')) return f.importHeldUnknown;
  if (name.includes('dup')) return f.importDuplicate;
  return f.importReconciled;
}

/** Imports the file; with the account the person chose when the file does not say (account_not_named). */
export async function runImport(file: File, accountId?: string): Promise<ActionResult<ImportResult>> {
  const check = checkStatementFile(file.name, file.size, { pdf: false });
  if (!check.ok) {
    return {
      ok: false,
      error: {
        code: 'unsupported',
        title: 'Not a statement export',
        message: check.message,
        retryable: false,
      },
    };
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  return mutate({
    action: 'import_statement',
    real: async (ctx) =>
      imports.importStatement(ctx, {
        fileName: file.name,
        bytes,
        mimeType: mimeTypeFor(check.extension, file.type),
        via: 'web',
        ...(accountId === undefined ? {} : { accountId }),
      }),
    fixture: async () => fixtureImport(file.name),
    target: (r) => (r.importId === null ? undefined : { type: 'statement_import', id: r.importId }),
    detail: { extension: check.extension, bytes: file.size },
    overrides: {
      unsupported: {
        title: 'Format not recognised',
        message: 'Nett reads ComBank CSV and Sampath XLSX statement exports. This file looks different.',
      },
    },
  });
}

/** Where the result of an import lives. A repeat upload shows the earlier import. */
export function resultPath(result: ImportResult): string {
  if (result.importId !== null) return `/import/${result.importId}`;
  if (result.previousImportId !== undefined) return `/import/${result.previousImportId}?duplicate=1`;
  return '/import';
}
