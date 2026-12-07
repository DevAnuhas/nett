/**
 * What Explain and Answer read before the model call (docs/ai.md §4.2, §5.1), in one short
 * read-only transaction as the person: the question and its payment, the bounded window, the
 * person's people and spending categories, the cash wallet, relevant facts, and the states the
 * subject fingerprint is taken from (subject.ts), all as of that one read. Nothing here writes.
 */
import { dateInZone } from '@nett/core/ledger/dates.ts';
import type { Ctx } from '../db.ts';
import { loadPlaces, loadProfile } from '../engine/places.ts';
import { loadQuestionRow } from '../engine/question-rows.ts';
import { loadSnapshot, moneySide } from '../engine/reclassify.ts';
import type { ExplainSettings } from './config.ts';
import {
  descriptorForModel,
  isExplainable,
  merchantIdentity,
  namedIn,
  notExplainable,
  ownerName,
  questionGone,
  questionNotFound,
  relevantFacts,
  wholeIsOpen,
  windowCandidates,
} from './explain-subject.ts';
import type { ExplainableKind, WindowPayment } from './explain-subject.ts';
import type { NamedId } from './payload.ts';
import { loadSubjectStates } from './subject.ts';
import type { SubjectStates } from './subject.ts';
import type { CandidateFacts, ValidationContext } from './validate.ts';

const MAX_CONTEXT_PEOPLE = 100;
const MAX_CONTEXT_CATEGORIES = 100;

/** Everything the request, the validator and the fingerprint need, read at one moment. */
export interface ExplainSubject {
  questionId: string;
  questionKind: ExplainableKind;
  currency: string;
  payment: WindowPayment;
  candidates: WindowPayment[];
  people: NamedId[];
  categories: NamedId[];
  facts: string[];
  /** The owner's display name: scrubbed from descriptors, never sent. */
  ownerName: string | null;
  validation: Omit<ValidationContext, 'refs' | 'askedNames'>;
  states: SubjectStates;
}

/**
 * The question's subject as Explain reads it, or the refusal: `not_found` for a question that is
 * not the person's or no longer open, `invalid_input` for one about anything but a payment out.
 */
export async function loadExplainSubject(
  ctx: Ctx,
  input: { questionId: string; words: string },
  settings: ExplainSettings,
): Promise<ExplainSubject> {
  const question = await loadQuestionRow(ctx, input.questionId);
  if (question === null) throw questionNotFound();
  if (question.status !== 'open') throw questionGone();
  if (!isExplainable(question.kind) || question.transaction_id === null) throw notExplainable('question');
  const [places, profile] = await Promise.all([loadPlaces(ctx), loadProfile(ctx)]);
  const txn = await loadSnapshot(ctx, places, question.transaction_id);
  const side = moneySide(txn);
  if (txn.state === 'void') throw questionGone();
  if (side.amount >= 0) throw notExplainable('money_in');
  if (!wholeIsOpen(txn)) throw notExplainable('part_filed');
  const { currency } = side;
  const candidates = await windowCandidates(ctx, { id: txn.id, date: txn.purchaseDate, currency }, settings);
  const activePeople = places.list
    .filter((p) => p.kind === 'person' && !p.archived)
    .map((p) => ({ id: p.id, name: p.name }));
  const named = new Set(namedIn(input.words, activePeople));
  const people = activePeople
    .toSorted((a, b) => Number(named.has(b.id)) - Number(named.has(a.id)))
    .slice(0, MAX_CONTEXT_PEOPLE);
  const categories = places.list
    .filter((p) => p.kind === 'expense' && !p.archived && p.systemRole === null)
    .toSorted((a, b) => b.uses - a.uses)
    .slice(0, MAX_CONTEXT_CATEGORIES)
    .map((p) => ({ id: p.id, name: p.name }));
  const cash = places.role('cash_wallet');
  const merchant = merchantIdentity(txn.merchant);
  const facts = await relevantFacts(
    ctx,
    merchant?.key ?? null,
    people.filter((p) => named.has(p.id)).map((p) => p.id),
    settings.maxFacts,
  );
  const payment = {
    transactionId: txn.id,
    descriptor: descriptorForModel(txn),
    description: txn.description,
    amountMinor: side.amount,
    date: txn.purchaseDate,
  };
  const states = await loadSubjectStates(ctx, {
    transactionIds: [txn.id, ...candidates.map((c) => c.transactionId)],
    placeIds: [...people.map((p) => p.id), ...categories.map((c) => c.id), cash.id],
  });
  return {
    questionId: question.id,
    questionKind: question.kind,
    ownerName: await ownerName(ctx),
    currency,
    payment,
    candidates,
    people,
    categories,
    facts,
    states,
    validation: {
      currency,
      payment: {
        transactionId: txn.id,
        date: txn.purchaseDate,
        description: txn.description,
        amountMinor: side.amount,
      },
      candidates: new Map<string, CandidateFacts>(
        candidates.map((c) => [
          c.transactionId,
          {
            transactionId: c.transactionId,
            date: c.date,
            description: c.description,
            amountMinor: c.amountMinor,
          },
        ]),
      ),
      people: new Map(people.map((p) => [p.id, p.name])),
      categories: new Map(categories.map((c) => [c.id, c.name])),
      cash: { accountId: cash.id, name: cash.name, currency: cash.currency?.trim() ?? '' },
      today: dateInZone(ctx.now, profile.timeZone),
      trackFrom: profile.trackFrom,
      merchant,
    },
  };
}
