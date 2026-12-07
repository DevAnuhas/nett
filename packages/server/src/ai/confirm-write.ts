/**
 * What Confirm writes to the ledger (docs/ai.md §5.5): exactly the stored drafts, never a fresh
 * reading. Runs inside Confirm's transaction, after its checks and with the payments locked.
 *
 * - `new_person`: a person place.
 * - `payment`: its non-money side, each part exactly its amount: the owner's share and every gift
 *   to the category, every owes and already_paid share to its person. The money line is untouched.
 * - `repayment`: the incoming payment's non-money side to the person (kind settlement), linked
 *   `settles` to the payment.
 * - `cash`: a new settlement on the cash place, they paid me (Cash +, person −).
 * - `person_balance`: nothing (it states the change the others make).
 * Every transaction is balanced (`assertBalanced` in insertDrafts, the deferred check at commit).
 */
import { settlement } from '@nett/core/ledger/drafts.ts';
import type { ClassifyingAction } from '@nett/core/rules/index.ts';
import type {
  CashDraft,
  NewPersonDraft,
  PaymentDraft,
  ProposalDraft,
  ProposalPerson,
  RepaymentDraft,
} from '../contracts-ai.ts';
import type { Ctx } from '../db.ts';
import { sourceOf } from '../engine/cash.ts';
import type { Places } from '../engine/places.ts';
import {
  classificationLines,
  fileExactly,
  loadSnapshots,
  recordCategoryCorrection,
} from '../engine/reclassify.ts';
import type { TxnSnapshot } from '../engine/reclassify.ts';
import { insertDrafts, insertLinks } from '../engine/write.ts';
import { NettError } from '../errors.ts';
import type { BeforeState, PaymentBefore } from './proposals.ts';

/** The drafts by kind. A kind this server does not write refuses the whole proposal. */
export interface Plan {
  payment: PaymentDraft;
  repayments: RepaymentDraft[];
  cash: CashDraft[];
  newPeople: NewPersonDraft[];
}

/** The plan of a stored preview, or `invalid_input` when there is nothing to confirm. */
export function planOf(drafts: readonly ProposalDraft[]): Plan {
  const payments = drafts.filter((d): d is PaymentDraft => d.kind === 'payment');
  const [payment] = payments;
  if (payment === undefined || payments.length !== 1) {
    throw new NettError(
      'invalid_input',
      'There is nothing to confirm here. Explain it again, or choose an answer.',
    );
  }
  return {
    payment,
    repayments: drafts.filter((d): d is RepaymentDraft => d.kind === 'repayment'),
    cash: drafts.filter((d): d is CashDraft => d.kind === 'cash'),
    newPeople: drafts.filter((d): d is NewPersonDraft => d.kind === 'new_person'),
  };
}

/** The payments a plan changes, payment first. */
export function changedIds(plan: Plan): string[] {
  return [plan.payment.transactionId, ...plan.repayments.map((r) => r.transactionId)];
}

/** How each changed payment's classification is stamped: the person's answer, or an agent's. */
export function classifiedVia(ctx: Ctx): 'answer' | 'agent' {
  return sourceOf(ctx) === 'agent' ? 'agent' : 'answer';
}

export interface Written {
  before: BeforeState;
  cashIds: string[];
  peopleIds: string[];
}

function personIdOf(person: ProposalPerson, created: Readonly<Record<string, string>>): string {
  if (person.kind === 'existing') return person.personId;
  const id = created[person.key];
  if (id === undefined) {
    throw new NettError('invalid_input', 'a new person in this proposal was never created');
  }
  return id;
}

/** The kind the payment takes, as an answer with the same effect would set it (kindFor). */
function paymentAction(payment: PaymentDraft, owedPersonId: string | null): ClassifyingAction {
  if (payment.myShare === null) {
    return { type: 'person', personId: owedPersonId ?? '' };
  }
  if (owedPersonId === null) return { type: 'categorize', categoryId: payment.myShare.categoryId };
  return {
    type: 'split',
    categoryId: payment.myShare.categoryId,
    myWeight: 1,
    shares: [{ personId: owedPersonId, weight: 1 }],
  };
}

async function writePayment(
  ctx: Ctx,
  places: Places,
  input: { payment: PaymentDraft; txn: TxnSnapshot; created: Readonly<Record<string, string>> },
): Promise<void> {
  const { payment, created } = input;
  const owed = payment.shares.filter((s) => s.relation !== 'gift');
  let category = payment.myShare?.amount.minor ?? 0;
  for (const s of payment.shares) if (s.relation === 'gift') category += s.amount.minor;
  const parts = [
    ...(payment.myShare === null ? [] : [{ placeId: payment.myShare.categoryId, amount: category }]),
    ...owed.map((s) => ({ placeId: personIdOf(s.person, created), amount: s.amount.minor })),
  ];
  const [first] = owed;
  const action = paymentAction(payment, first === undefined ? null : personIdOf(first.person, created));
  await fileExactly(ctx, places, input.txn, { parts, kindAction: action });
  if (classifiedVia(ctx) === 'answer') await recordCategoryCorrection(ctx, input.txn.id, action);
}

async function createPeople(ctx: Ctx, people: readonly NewPersonDraft[]): Promise<Record<string, string>> {
  const created: Record<string, string> = {};
  for (const person of people) {
    // oxlint-disable-next-line no-await-in-loop -- in key order, so ids follow the preview
    const [row] = await ctx.tx<{ id: string }[]>`
      insert into nett.accounts (kind, name) values ('person', ${person.name}) returning id`;
    if (row === undefined) throw new Error('a new person was not created');
    created[person.key] = row.id;
  }
  return created;
}

/** Each changed payment as it is now: what Undo will put back. */
async function beforeOf(
  ctx: Ctx,
  txns: ReadonlyMap<string, TxnSnapshot>,
  questionId: string,
): Promise<Record<string, PaymentBefore>> {
  const ids = [...txns.keys()];
  const meta = await ctx.tx<{ id: string; confidence: number; classified_via: string }[]>`
    select id, confidence, classified_via::text as classified_via from nett.transactions where id = any(${ids}::uuid[])`;
  const open = await ctx.tx<{ transaction_id: string; kind: 'categorize' | 'transfer_or_spend' }[]>`
    select transaction_id, kind from nett.questions
    where transaction_id = any(${ids}::uuid[]) and status = 'open' and id <> ${questionId}
      and kind in ('categorize', 'transfer_or_spend')`;
  const out: Record<string, PaymentBefore> = {};
  for (const [id, txn] of txns) {
    const m = meta.find((r) => r.id === id);
    out[id] = {
      lines: classificationLines(txn),
      kind: txn.kind,
      ruleId: txn.ruleId,
      confidence: m?.confidence ?? 0,
      classifiedVia: m?.classified_via ?? 'unknown',
      openQuestionKinds: open.filter((q) => q.transaction_id === id).map((q) => q.kind),
    };
  }
  return out;
}

/** Writes the plan. The caller has locked the payments and checked the fingerprint. */
export async function writePlan(
  ctx: Ctx,
  places: Places,
  input: { plan: Plan; questionId: string },
): Promise<Written> {
  const { plan } = input;
  const txns = await loadSnapshots(ctx, places, changedIds(plan));
  const snapshot = (id: string): TxnSnapshot => {
    const txn = txns.get(id);
    if (txn === undefined) throw new NettError('not_found', 'transaction not found');
    return txn;
  };
  const payments = await beforeOf(ctx, txns, input.questionId);
  const created = await createPeople(ctx, plan.newPeople);
  await writePayment(ctx, places, {
    payment: plan.payment,
    txn: snapshot(plan.payment.transactionId),
    created,
  });
  for (const r of plan.repayments) {
    const personId = personIdOf(r.person, created);
    // oxlint-disable-next-line no-await-in-loop -- each payment rewrites its own lines
    await fileExactly(ctx, places, snapshot(r.transactionId), {
      parts: [{ placeId: personId, amount: r.amount.minor }],
      kindAction: { type: 'person', personId },
    });
  }
  const links = plan.repayments.map((r) => ({ from: r.transactionId, to: plan.payment.transactionId }));
  await insertLinks(
    ctx,
    links.map((l) => ({ kind: 'settles', ...l })),
  );
  const source = sourceOf(ctx);
  const cash = plan.cash.map((c) => ({
    id: crypto.randomUUID(),
    evidence: [{ role: source }],
    draft: settlement({
      meta: {
        state: 'confirmed',
        source,
        purchaseDate: c.date,
        description: `${c.person.name} paid me back`,
      },
      account: { place: { by: 'id', accountId: c.accountId } },
      person: { by: 'id', accountId: personIdOf(c.person, created) },
      amount: c.amount.minor,
      currency: c.amount.currency,
      direction: c.direction,
    }),
  }));
  await insertDrafts(ctx, places, cash);
  await ctx.tx`
    update nett.transactions set classified_via = ${classifiedVia(ctx)} where id = any(${changedIds(plan)}::uuid[])`;
  return {
    before: { payments, newPeople: created, links },
    cashIds: cash.map((c) => c.id),
    peopleIds: Object.values(created),
  };
}
