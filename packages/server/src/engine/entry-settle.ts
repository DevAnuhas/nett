/** settlePerson (ARCHITECTURE.md §5.5): repayments either way between me and a person. */
import { settlement } from '@nett/core/ledger/drafts.ts';
import type { Ctx } from '../db.ts';
import type { SettlePersonInput } from '../contracts.ts';
import { NettError } from '../errors.ts';
import { sourceOf } from './cash.ts';
import { assertAmount, entryState, moneyPlace, pastEntryDate } from './entry-kit.ts';
import { finishEntry } from './entry-finish.ts';
import { loadPlaces, loadProfile } from './places.ts';

export async function settleEntry(ctx: Ctx, input: SettlePersonInput): Promise<string> {
  assertAmount(input.amount);
  const [places, profile] = await Promise.all([loadPlaces(ctx), loadProfile(ctx)]);
  const person = places.get(input.personId);
  if (person.kind !== 'person' || person.archived) {
    throw new NettError('invalid_input', `${person.name} is not a person`);
  }
  const place = moneyPlace(places, input.accountId, input.amount.currency);
  const source = sourceOf(ctx);
  const draft = settlement({
    meta: {
      state: entryState(place),
      source,
      purchaseDate: pastEntryDate(ctx, profile, input.date),
      description: input.direction === 'they_paid_me' ? `${person.name} paid me back` : `Paid ${person.name}`,
      note: input.note?.trim().slice(0, 500) ?? null,
    },
    account: { place: { by: 'id', accountId: place.id } },
    person: { by: 'id', accountId: person.id },
    amount: input.amount.minor,
    currency: input.amount.currency,
    direction: input.direction,
  });
  return finishEntry(ctx, {
    places,
    profile,
    draft,
    evidence: [{ role: source }],
    confirmNotDuplicate: input.confirmNotDuplicate === true,
  });
}
