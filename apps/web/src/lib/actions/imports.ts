'use server';
/**
 * Statement upload. On success the browser lands on the result screen for that import. Two steps
 * come back instead of a redirect, and keep the file in the browser:
 *  - a file that does not say which account it is for: choose the account, and import again;
 *  - while learning formats is on (D-131), a file nothing reads yet, or one its saved layout reads
 *    but that fails a check: the offer to learn its layout (again), and, when its dates read two
 *    ways, the choice of day first or month first.
 */
import { redirect } from 'next/navigation';
import { z } from 'zod';
import type { ImportResult } from '@nett/server/contracts.ts';
import type { ActionResult } from '@/lib/data/result';
import { accountChoices, offerToLearn, runLearn } from '@/lib/import/learn';
import type { LearnOffer, StatementAccount } from '@/lib/import/learn';
import { resultPath, runImport } from '@/lib/import/run-import';
import { uiError } from '@/lib/ui-error';

/** What an upload can come back with instead of a redirect. */
export type ImportStep = { learn: LearnOffer } | { chooseAccount: { accounts: StatementAccount[] } };

/**
 * What learning can come back with instead of a redirect, a question for the person: the dates
 * read two ways, or a card's balance that does not say whether it is owed (its words).
 */
export type LearnStep = { chooseDates: true } | { chooseOwed: { question: string } };

const IMPORT = z.object({ accountId: z.uuid().optional() });

export async function importStatementAction(formData: FormData): Promise<ActionResult<ImportStep>> {
  const file = formData.get('statement');
  const parsed = IMPORT.safeParse({ accountId: formData.get('accountId') ?? undefined });
  if (!(file instanceof File) || !parsed.success) return { ok: false, error: uiError('invalid_input') };
  const { accountId } = parsed.data;
  if (accountId === undefined) {
    const offer = await offerToLearn(file);
    if (offer !== null) return { ok: true, data: { learn: offer } };
  }
  const result = await runImport(file, accountId);
  if (!result.ok) return result;
  if (result.data.heldReason?.kind === 'account_not_named' && accountId === undefined) {
    return { ok: true, data: { chooseAccount: { accounts: await accountChoices() } } };
  }
  return redirect(resultPath(result.data));
}

const LEARN = z.object({
  accountId: z.uuid(),
  relearn: z.enum(['0', '1']).default('0'),
  dateOrder: z.enum(['day_first', 'month_first']).optional(),
  cardOwed: z.enum(['yes', 'no']).optional(),
});

/** Learns the layout of a file for the account the person chose, and imports it. */
export async function learnStatementAction(formData: FormData): Promise<ActionResult<LearnStep>> {
  const file = formData.get('statement');
  const parsed = LEARN.safeParse({
    accountId: formData.get('accountId'),
    relearn: formData.get('relearn') ?? undefined,
    dateOrder: formData.get('dateOrder') ?? undefined,
    cardOwed: formData.get('cardOwed') ?? undefined,
  });
  if (!(file instanceof File) || !parsed.success) return { ok: false, error: uiError('invalid_input') };
  const { accountId, relearn, dateOrder, cardOwed } = parsed.data;
  const result = await runLearn(file, {
    accountId,
    relearn: relearn === '1',
    ...(dateOrder === undefined ? {} : { dateOrder }),
    ...(cardOwed === undefined ? {} : { cardOwed: cardOwed === 'yes' }),
  });
  if (!result.ok) return result;
  const step = questionOf(result.data.heldReason, { dateOrder, cardOwed });
  return step === null ? redirect(resultPath(result.data)) : { ok: true, data: step };
}

/** The question a learning hold puts to the person, unless they already answered it. */
function questionOf(
  held: ImportResult['heldReason'],
  answered: { dateOrder: string | undefined; cardOwed: string | undefined },
): LearnStep | null {
  if (held?.kind !== 'format_check_failed') return null;
  if (held.check === 'ambiguous_dates' && answered.dateOrder === undefined) return { chooseDates: true };
  if (held.check === 'card_direction' && answered.cardOwed === undefined) {
    return { chooseOwed: { question: held.message } };
  }
  return null;
}
