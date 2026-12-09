'use server';
/**
 * Statement upload. On success the browser lands on the result screen for that import. While
 * learning formats is on (D-131), a file nothing reads yet comes back as an offer to learn it.
 */
import { redirect } from 'next/navigation';
import { z } from 'zod';
import type { ActionResult } from '@/lib/data/result';
import { offerToLearn, runLearn } from '@/lib/import/learn';
import type { LearnOffer } from '@/lib/import/learn';
import { resultPath, runImport } from '@/lib/import/run-import';
import { uiError } from '@/lib/ui-error';

/** What an upload can come back with instead of a redirect: an offer to learn the file's layout. */
export interface ImportStep {
  learn: LearnOffer;
}

export async function importStatementAction(formData: FormData): Promise<ActionResult<ImportStep>> {
  const file = formData.get('statement');
  if (!(file instanceof File)) return { ok: false, error: uiError('invalid_input') };
  const offer = await offerToLearn(file);
  if (offer !== null) return { ok: true, data: { learn: offer } };
  const result = await runImport(file);
  if (!result.ok) return result;
  return redirect(resultPath(result.data));
}

const LEARN = z.object({ accountId: z.uuid(), relearn: z.enum(['0', '1']).default('0') });

/** Learns the layout of a file nothing reads yet, for the account the person chose, and imports it. */
export async function learnStatementAction(formData: FormData): Promise<ActionResult<never>> {
  const file = formData.get('statement');
  const parsed = LEARN.safeParse({
    accountId: formData.get('accountId'),
    relearn: formData.get('relearn') ?? undefined,
  });
  if (!(file instanceof File) || !parsed.success) return { ok: false, error: uiError('invalid_input') };
  const result = await runLearn(file, {
    accountId: parsed.data.accountId,
    relearn: parsed.data.relearn === '1',
  });
  if (!result.ok) return result;
  return redirect(resultPath(result.data));
}
