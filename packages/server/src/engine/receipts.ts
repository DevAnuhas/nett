/**
 * attachReceipt (ARCHITECTURE.md §5.3): store the photo, then attach it to the given transaction,
 * join an existing card/bank/cash line with the same amount and date, or create an entry whose
 * payer is Unassigned payment until the SMS / statement row joins it.
 */
import type { Ctx } from '../db.ts';
import { maybeOne } from '../db.ts';
import type { AttachReceiptInput, AttachReceiptResult } from '../contracts.ts';
import { NettError } from '../errors.ts';
import { entryDraft } from './entry-draft.ts';
import { finishEntry } from './entry-finish.ts';
import { assertAmount, entryDate, entryState, merchantKey, moneyPlace } from './entry-kit.ts';
import { afterPosted } from './hooks.ts';
import { loadPlaces, loadProfile, lockPostingPlace } from './places.ts';
import { lockTransactions } from './question-rows.ts';
import { assertTransaction, attachTo, receiptJoinCandidates, storePhoto } from './receipt-store.ts';

function receiptDescription(merchant: string | undefined): string {
  const text = merchant?.trim().slice(0, 200) ?? '';
  return text.length > 0 ? text : 'Receipt';
}

export async function attach(ctx: Ctx, input: AttachReceiptInput): Promise<AttachReceiptResult> {
  const [places, profile] = await Promise.all([loadPlaces(ctx), loadProfile(ctx)]);
  const extracted = input.extracted ?? {};
  if (input.transactionId === undefined && extracted.total === undefined) {
    throw new NettError('invalid_input', 'give the receipt total (or the transaction it belongs to)');
  }
  if (input.transactionId !== undefined) await assertTransaction(ctx, places, input.transactionId);
  const photo = await storePhoto(ctx, input, profile);
  if (photo.existing) {
    const attached = maybeOne(
      await ctx.tx<
        { transaction_id: string }[]
      >`select transaction_id from nett.evidence where original_id = ${photo.id} order by created_at limit 1`,
    );
    // The same photo twice is the same receipt: never a second entry.
    if (attached) {
      return { originalId: photo.id, transactionId: attached.transaction_id, created: false, joined: false };
    }
  }
  if (input.transactionId !== undefined) {
    const locked = await lockTransactions(ctx, [input.transactionId]);
    if (locked.size === 0) throw new NettError('not_found', 'transaction not found');
    await attachTo(ctx, places, {
      transactionId: input.transactionId,
      photoId: photo.id,
      categoryId: extracted.categoryId,
    });
    return { originalId: photo.id, transactionId: input.transactionId, created: false, joined: false };
  }
  const { total } = extracted;
  if (!total) throw new NettError('invalid_input', 'give the receipt total');
  assertAmount(total);
  const place = input.accountId === undefined ? null : moneyPlace(places, input.accountId, total.currency);
  const date = entryDate(ctx, profile, extracted.date);
  const merchant = merchantKey(extracted.merchant);
  const match = {
    minor: total.minor,
    currency: total.currency,
    date,
    merchant,
    accountId: place?.id ?? null,
  };
  // A bank or card account's posting lock first, as a statement import takes it (D-070), then the
  // candidates in the common payment order; choose from those still eligible.
  await lockPostingPlace(ctx, place);
  const locked = await lockTransactions(ctx, await receiptJoinCandidates(ctx, match));
  const [joined] = locked.size === 0 ? [] : await receiptJoinCandidates(ctx, match, [...locked]);
  if (joined !== undefined) {
    await attachTo(ctx, places, {
      transactionId: joined,
      photoId: photo.id,
      categoryId: extracted.categoryId,
    });
    await afterPosted(ctx, [joined]);
    return { originalId: photo.id, transactionId: joined, created: false, joined: true };
  }
  const unassigned = places.role('unassigned_payment');
  const { draft, open, ruleIds } = await entryDraft(ctx, {
    places,
    profile,
    meta: {
      state: entryState(place),
      source: 'photo',
      purchaseDate: date,
      description: receiptDescription(extracted.merchant),
      merchant,
      note: extracted.note?.trim().slice(0, 500) ?? null,
      confidence: 100,
    },
    leg:
      place === null
        ? { place: { by: 'role', role: 'unassigned_payment' }, accountId: unassigned.id }
        : { place: { by: 'id', accountId: place.id }, accountId: place.id },
    signedAmount: -total.minor,
    currency: total.currency,
    action:
      extracted.categoryId === undefined ? null : { type: 'categorize', categoryId: extracted.categoryId },
  });
  const id = await finishEntry(ctx, {
    places,
    profile,
    draft,
    evidence: [{ role: 'receipt', originalId: photo.id }],
    open,
    ruleIds,
    confirmNotDuplicate: input.confirmNotDuplicate === true,
  });
  return { originalId: photo.id, transactionId: id, created: true, joined: false };
}
