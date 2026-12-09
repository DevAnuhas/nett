/** One import path for the upload action and the share-sheet route. */
import 'server-only';
import { imports } from '@nett/server';
import type { ImportResult } from '@nett/server/contracts.ts';
import { mutate } from '@/lib/data/mutate';
import type { ActionResult } from '@/lib/data/result';
import { checkStatementFile, mimeTypeFor } from './statement-file';

async function fixtureImport(fileName: string): Promise<ImportResult> {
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
  const check = checkStatementFile(file.name, file.size);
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
