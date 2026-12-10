'use server';
/**
 * Statement upload, through the one entry the app uses too (lib/import/submit.ts). On success the
 * browser lands on the result screen for that import. Steps come back instead of a redirect, and
 * keep the file in the browser (with a PDF's password, for this upload only):
 *  - a locked PDF: its password, asked again when the one given didn't open it;
 *  - a file that does not say which account it is for: choose the account, and import again;
 *  - while learning formats is on (D-131), a file nothing reads yet, or one its saved layout reads
 *    but that fails a check: the offer to learn its layout (again), and, when its dates read two
 *    ways or a card's balance doesn't say, the question for the person.
 */
import { redirect } from 'next/navigation';
import { z } from 'zod';
import type { ImportResult } from '@nett/server/contracts.ts';
import type { ActionResult } from '@/lib/data/result';
import { accountChoices } from '@/lib/import/learn';
import type { LearnOffer, StatementAccount } from '@/lib/import/learn';
import { resultPath } from '@/lib/import/run-import';
import { submitUpload } from '@/lib/import/submit';
import { uiError } from '@/lib/ui-error';

/** A locked PDF's password: asked for, or asked again because the one given didn't open it. */
export interface PasswordStep {
  wrong: boolean;
  message: string;
}

/** What an upload can come back with instead of a redirect. */
export type ImportStep =
  | { learn: LearnOffer }
  | { chooseAccount: { accounts: StatementAccount[] } }
  | { password: PasswordStep };

/**
 * What learning can come back with instead of a redirect, a question for the person: the dates
 * read two ways, or a card's balance that does not say whether it is owed (its words).
 */
export type LearnStep = { chooseDates: true } | { chooseOwed: { question: string } };

/** The longest PDF password the server takes (docs/learned-formats.md §8.4). */
const PASSWORD = z.string().min(1).max(128).optional();

const IMPORT = z.object({ accountId: z.uuid().optional(), password: PASSWORD });

/** A form field as zod reads it: absent or empty is undefined. */
function field(formData: FormData, name: string): unknown {
  const value = formData.get(name);
  return value === null || value === '' ? undefined : value;
}

export async function importStatementAction(formData: FormData): Promise<ActionResult<ImportStep>> {
  const file = formData.get('statement');
  const parsed = IMPORT.safeParse({
    accountId: field(formData, 'accountId'),
    password: field(formData, 'pdfPassword'),
  });
  if (!(file instanceof File) || !parsed.success) return { ok: false, error: uiError('invalid_input') };
  const { accountId, password } = parsed.data;
  const upload = await submitUpload(file, {
    ...(accountId === undefined ? {} : { accountId }),
    ...(password === undefined ? {} : { password }),
  });
  if (!upload.ok) return upload;
  const { data } = upload;
  if (data.kind === 'needs_password') {
    return { ok: true, data: { password: { wrong: data.wrong, message: data.message } } };
  }
  if (data.kind === 'offer_learn') return { ok: true, data: { learn: data.offer } };
  if (data.result.heldReason?.kind === 'account_not_named' && accountId === undefined) {
    return { ok: true, data: { chooseAccount: { accounts: await accountChoices() } } };
  }
  return redirect(resultPath(data.result));
}

const LEARN = z.object({
  accountId: z.uuid(),
  relearn: z.enum(['0', '1']).default('0'),
  dateOrder: z.enum(['day_first', 'month_first']).optional(),
  cardOwed: z.enum(['yes', 'no']).optional(),
  password: PASSWORD,
});

/** Learns the layout of a file for the account the person chose, and imports it. */
export async function learnStatementAction(formData: FormData): Promise<ActionResult<LearnStep>> {
  const file = formData.get('statement');
  const parsed = LEARN.safeParse({
    accountId: field(formData, 'accountId'),
    relearn: field(formData, 'relearn'),
    dateOrder: field(formData, 'dateOrder'),
    cardOwed: field(formData, 'cardOwed'),
    password: field(formData, 'pdfPassword'),
  });
  if (!(file instanceof File) || !parsed.success) return { ok: false, error: uiError('invalid_input') };
  const { accountId, relearn, dateOrder, cardOwed, password } = parsed.data;
  const upload = await submitUpload(file, {
    accountId,
    ...(password === undefined ? {} : { password }),
    learn: {
      relearn: relearn === '1',
      ...(dateOrder === undefined ? {} : { dateOrder }),
      ...(cardOwed === undefined ? {} : { cardOwed: cardOwed === 'yes' }),
    },
  });
  if (!upload.ok) return upload;
  const { data } = upload;
  // The password went with the file from the step that asked for it; one that no longer opens it
  // (or an offer, which a request to learn never gets) ends this attempt with its words.
  if (data.kind !== 'imported') {
    const message = data.kind === 'needs_password' ? data.message : 'Choose the file again.';
    return { ok: false, error: { ...uiError('invalid_input'), message } };
  }
  const step = questionOf(data.result.heldReason, { dateOrder, cardOwed });
  return step === null ? redirect(resultPath(data.result)) : { ok: true, data: step };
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
