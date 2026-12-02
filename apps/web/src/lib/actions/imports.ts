'use server';
/** Statement upload. On success the browser lands on the result screen for that import. */
import { redirect } from 'next/navigation';
import type { ActionResult } from '@/lib/data/result';
import { resultPath, runImport } from '@/lib/import/run-import';
import { uiError } from '@/lib/ui-error';

export async function importStatementAction(formData: FormData): Promise<ActionResult<never>> {
  const file = formData.get('statement');
  if (!(file instanceof File)) return { ok: false, error: uiError('invalid_input') };
  const result = await runImport(file);
  if (!result.ok) return result;
  return redirect(resultPath(result.data));
}
