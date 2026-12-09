/** addTransaction (ARCHITECTURE.md §5.3). */
import type { ClassifyingAction } from '@nett/core/rules/index.ts';
import type { Ctx } from '../db.ts';
import type { AddTransactionInput } from '../contracts.ts';
import { NettError } from '../errors.ts';
import { sourceOf } from './cash.ts';
import {
  assertAmount,
  assertProject,
  cleanText,
  entryState,
  merchantKey,
  moneyPlace,
  pastEntryDate,
} from './entry-kit.ts';
import { loadPlaces, loadProfile } from './places.ts';
import { validateAction } from './reclassify.ts';
import { entryDraft } from './entry-draft.ts';
import { finishEntry } from './entry-finish.ts';

/** At most one classification may be given; it becomes the action. */
function actionOf(input: AddTransactionInput): ClassifyingAction | null {
  const given = [input.split, input.personId, input.categoryId, input.incomeAccountId].filter(
    (x) => x !== undefined,
  );
  if (given.length > 1) {
    throw new NettError('invalid_input', 'give one of split, personId, categoryId or incomeAccountId');
  }
  if (input.split) return { type: 'split', ...input.split };
  if (input.personId !== undefined) return { type: 'person', personId: input.personId };
  if (input.categoryId !== undefined) return { type: 'categorize', categoryId: input.categoryId };
  if (input.incomeAccountId !== undefined) {
    if (input.direction !== 'in') throw new NettError('invalid_input', 'income is money in');
    return { type: 'income', incomeAccountId: input.incomeAccountId };
  }
  return null;
}

export async function addEntry(ctx: Ctx, input: AddTransactionInput): Promise<string> {
  assertAmount(input.amount);
  const description = cleanText(input.description, 'description', 200);
  const [places, profile] = await Promise.all([loadPlaces(ctx), loadProfile(ctx)]);
  if (input.accountId === undefined && input.direction === 'in') {
    throw new NettError('invalid_input', 'say which account the money came into');
  }
  const place = moneyPlace(places, input.accountId ?? places.role('cash_wallet').id, input.amount.currency);
  await assertProject(ctx, input.projectId);
  const action = actionOf(input);
  if (action) validateAction(places, action, input.amount.currency);
  const source = input.source ?? sourceOf(ctx);
  const { draft, open, ruleIds } = await entryDraft(ctx, {
    places,
    profile,
    meta: {
      state: entryState(place),
      source,
      purchaseDate: pastEntryDate(ctx, profile, input.date),
      description,
      merchant: merchantKey(input.merchant),
      projectId: input.projectId ?? null,
      note: input.note?.trim().slice(0, 500) ?? null,
      confidence: 100,
    },
    leg: { place: { by: 'id', accountId: place.id }, accountId: place.id },
    signedAmount: input.direction === 'out' ? -input.amount.minor : input.amount.minor,
    currency: input.amount.currency,
    action,
  });
  return finishEntry(ctx, {
    places,
    profile,
    draft,
    evidence: [{ role: source }],
    open,
    ruleIds,
    confirmNotDuplicate: input.confirmNotDuplicate === true,
    settleHeld: true,
  });
}
