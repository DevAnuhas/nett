'use server';
/** Statement upload. On success the browser lands on the result screen for that import. */
import { redirect } from 'next/navigation';
import { imports } from '@nett/server';
import type { ImportResult } from '@nett/server/contracts.ts';
import { mutate } from '@/lib/data/mutate';
import type { ActionResult } from '@/lib/data/result';
import { checkStatementFile, mimeTypeFor } from '@/lib/import/statement-file';
import { uiError } from '@/lib/ui-error';

export interface ImportFormState {
  error: { title: string; message: string } | null;
}

async function fixtureImport(fileName: string): Promise<ImportResult> {
  const f = await import('@/dev/fixtures');
  const name = fileName.toLowerCase();
  if (name.includes('held')) return f.importHeldRow;
  if (name.includes('gap')) return f.importHeldGap;
  if (name.includes('unknown')) return f.importHeldUnknown;
  if (name.includes('dup')) return f.importDuplicate;
  return f.importReconciled;
}

function resultPath(result: ImportResult): string {
  if (result.importId !== null) return `/import/${result.importId}`;
  if (result.previousImportId !== undefined) return `/import/${result.previousImportId}?duplicate=1`;
  return '/import';
}

export async function importStatementAction(formData: FormData): Promise<ActionResult<never>> {
  const file = formData.get('statement');
  if (!(file instanceof File)) return { ok: false, error: uiError('invalid_input') };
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
  const result = await mutate({
    action: 'import_statement',
    real: async (ctx) =>
      imports.importStatement(ctx, {
        fileName: file.name,
        bytes,
        mimeType: mimeTypeFor(check.extension, file.type),
        via: 'web',
      }),
    fixture: async () => fixtureImport(file.name),
    target: (r) => (r.importId === null ? undefined : { type: 'statement_import', id: r.importId }),
    detail: { extension: check.extension, bytes: file.size },
    overrides: {
      unsupported: {
        title: 'Format not recognised',
        message: 'nett reads ComBank CSV and Sampath XLSX statement exports. This file looks different.',
      },
    },
  });
  if (!result.ok) return result;
  return redirect(resultPath(result.data));
}
