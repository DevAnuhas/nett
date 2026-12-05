/**
 * The AI contract (contracts-ai.ts, contracts-ai-model.ts; docs/ai.md, D-117), pinned where types
 * can pin it: the shapes agreed with the iPhone side, the pre-selection pairing, the use-case
 * signatures, and exactly what may be sent to OpenAI. Nothing here runs a use-case: there is none
 * yet. The acceptance example is written out in the contract's own types to show they carry it to
 * the cent.
 */
import { describe, expect, expectTypeOf, it } from 'vitest';
import { money, negate, sumMoney, zero } from '@nett/core/money.ts';
import type { Money } from '@nett/core/types.ts';
import type {
  AiApiError,
  AiPorts,
  AiCaller,
  AiConsent,
  AiProfileFields,
  AiUseCases,
  AnswerAuditAction,
  CategoryDecisionRequest,
  ConfirmProposalInput,
  ConfirmResult,
  ExplainAuditAction,
  ExplainResult,
  ExplanationOutput,
  ExplanationRequest,
  FollowUp,
  MemoryFact,
  ModelCategory,
  ModelPayment,
  PaymentDraft,
  ProposalDraft,
  ProposalConflict,
  ProposalPerson,
  QuestionPreselection,
  QuestionProvenance,
  UndoProposalInput,
  UndoResult,
} from '../../src/contracts.ts';
import type { Actor, Ctx, Sql } from '../../src/db.ts';
import type { AiUnavailableReason } from '../../src/errors.ts';
import type { UndoRefusal } from '../../src/contracts-undo.ts';
import type { AiProfileUseCases } from '../../src/contracts-ai.ts';
import { getProfile, updateProfile } from '../../src/access.ts';
import { ai } from '../../src/index.ts';

const LKR = 'LKR';

describe('the agreed shapes', () => {
  it('question provenance is rule, confirmed, suggested or none', () => {
    expectTypeOf<QuestionProvenance>().toEqualTypeOf<'rule' | 'confirmed' | 'suggested' | 'none'>();
  });

  it('pre-selects an option exactly when there is a provenance', () => {
    expectTypeOf<{ provenance: 'none'; preselectedOptionId: null }>().toExtend<QuestionPreselection>();
    expectTypeOf<{ provenance: 'suggested'; preselectedOptionId: string }>().toExtend<QuestionPreselection>();
    expectTypeOf<{ provenance: 'none'; preselectedOptionId: string }>().not.toExtend<QuestionPreselection>();
    expectTypeOf<{ provenance: 'rule'; preselectedOptionId: null }>().not.toExtend<QuestionPreselection>();
  });

  it('explain and answer give proposalId, version, understood, followUp, preview, remember', () => {
    expectTypeOf<keyof ExplainResult>().toEqualTypeOf<
      'proposalId' | 'version' | 'understood' | 'followUp' | 'preview' | 'remember'
    >();
    expectTypeOf<keyof FollowUp>().toEqualTypeOf<'question' | 'kind'>();
  });

  it('confirm gives created, changed and an undo ticket of proposalId and version', () => {
    expectTypeOf<keyof ConfirmResult>().toEqualTypeOf<'proposalId' | 'created' | 'changed' | 'undo'>();
    expectTypeOf<ConfirmResult['undo']>().toEqualTypeOf<{ proposalId: string; version: number }>();
    expectTypeOf<keyof UndoProposalInput>().toEqualTypeOf<'proposalId' | 'version'>();
    expectTypeOf<UndoProposalInput['version']>().toEqualTypeOf<ConfirmResult['undo']['version']>();
  });

  it('the profile carries aiEnabled, aiConsent { version, at }, aiConsented and aiDisclosureVersion', () => {
    // A new key here must also be stripped by the app API's profileWithoutAi until its wrapper.
    expectTypeOf<keyof AiProfileFields>().toEqualTypeOf<
      'aiEnabled' | 'aiConsent' | 'aiConsented' | 'aiDisclosureVersion'
    >();
    expectTypeOf<AiProfileFields['aiConsented']>().toEqualTypeOf<boolean>();
    expectTypeOf<AiProfileFields['aiDisclosureVersion']>().toEqualTypeOf<string>();
    expectTypeOf<AiProfileFields['aiConsent']>().toEqualTypeOf<AiConsent | null>();
    expectTypeOf<keyof AiConsent>().toEqualTypeOf<'version' | 'at'>();
  });

  it('the preview has five kinds of draft, every amount a Money', () => {
    expectTypeOf<ProposalDraft['kind']>().toEqualTypeOf<
      'new_person' | 'payment' | 'repayment' | 'cash' | 'person_balance'
    >();
    expectTypeOf<PaymentDraft['total']>().toEqualTypeOf<Money>();
  });

  it('a memory fact keeps the original words, its source and its date', () => {
    expectTypeOf<MemoryFact['originalWords']>().toEqualTypeOf<string>();
    expectTypeOf<keyof MemoryFact['source']>().toEqualTypeOf<'transactionId' | 'proposalId' | 'date'>();
  });
});

describe('the use-case signatures', () => {
  it('explain and answer hold no transaction across the model call: they take sql, never a Ctx', () => {
    expectTypeOf<Parameters<AiUseCases['explainQuestion']>[0]>().toEqualTypeOf<Sql>();
    expectTypeOf<Parameters<AiUseCases['answerProposal']>[0]>().toEqualTypeOf<Sql>();
  });

  it('explain and answer audit themselves under the action their caller names, one per caller', () => {
    expectTypeOf<Parameters<AiUseCases['explainQuestion']>[1]>().toEqualTypeOf<
      AiCaller<ExplainAuditAction>
    >();
    expectTypeOf<Parameters<AiUseCases['answerProposal']>[1]>().toEqualTypeOf<AiCaller<AnswerAuditAction>>();
    expectTypeOf<AiCaller<ExplainAuditAction>['actor']>().toEqualTypeOf<Actor>();
    expectTypeOf<ExplainAuditAction>().toEqualTypeOf<
      'app.explain_question' | 'mcp.explain_question' | 'web.explain_question'
    >();
    expectTypeOf<AnswerAuditAction>().toEqualTypeOf<
      'app.answer_proposal' | 'mcp.answer_proposal' | 'web.answer_proposal'
    >();
    expectTypeOf<string>().not.toExtend<ExplainAuditAction>();
  });

  it('keeps explain and answer to four parameters, as max-params requires', () => {
    expectTypeOf<Parameters<AiUseCases['explainQuestion']>['length']>().toEqualTypeOf<4>();
    expectTypeOf<Parameters<AiUseCases['answerProposal']>['length']>().toEqualTypeOf<4>();
  });

  it('confirm takes the version optionally; the app API route requires it', () => {
    expectTypeOf<ConfirmProposalInput>().toEqualTypeOf<{ proposalId: string; version?: number }>();
  });

  it('confirm, undo, remember and memory run in one transaction, like every other use-case', () => {
    expectTypeOf<Parameters<AiUseCases['confirmProposal']>[0]>().toEqualTypeOf<Ctx>();
    expectTypeOf<Parameters<AiUseCases['undoProposal']>[0]>().toEqualTypeOf<Ctx>();
    expectTypeOf<Parameters<AiUseCases['rememberProposal']>[0]>().toEqualTypeOf<Ctx>();
    expectTypeOf<Parameters<AiUseCases['listMemory']>[0]>().toEqualTypeOf<Ctx>();
    expectTypeOf<ReturnType<AiUseCases['undoProposal']>>().toEqualTypeOf<Promise<UndoResult>>();
  });
});

describe('the implementation is held to the contract', () => {
  it('ai.* implements every AI use-case (typeof ai is an AiUseCases)', () => {
    expectTypeOf(ai).toExtend<AiUseCases>();
    expectTypeOf<keyof AiUseCases>().toExtend<keyof typeof ai>();
  });

  it('implements the memory, confirm, undo and remember use-cases exactly', () => {
    expectTypeOf(ai.listMemory).toEqualTypeOf<AiUseCases['listMemory']>();
    expectTypeOf(ai.updateMemoryFact).toEqualTypeOf<AiUseCases['updateMemoryFact']>();
    expectTypeOf(ai.deleteMemoryFact).toEqualTypeOf<AiUseCases['deleteMemoryFact']>();
    expectTypeOf(ai.confirmProposal).toEqualTypeOf<AiUseCases['confirmProposal']>();
    expectTypeOf(ai.undoProposal).toEqualTypeOf<AiUseCases['undoProposal']>();
  });

  it('explain and answer also take no ports (a runtime with no key: the gate then answers off)', () => {
    expectTypeOf(ai.rememberProposal).toEqualTypeOf<AiUseCases['rememberProposal']>();
    expectTypeOf(ai.explainQuestion).toExtend<AiUseCases['explainQuestion']>();
    expectTypeOf(ai.answerProposal).toExtend<AiUseCases['answerProposal']>();
    expectTypeOf<Parameters<typeof ai.explainQuestion>[2]>().toEqualTypeOf<AiPorts | null>();
  });

  it('the profile use-cases read and write the AI fields (GET and PATCH /v1/me stay one call)', () => {
    expectTypeOf(getProfile).toExtend<AiProfileUseCases['getProfile']>();
    expectTypeOf(updateProfile).toExtend<AiProfileUseCases['updateProfile']>();
    expectTypeOf<Parameters<typeof updateProfile>[1]>().toExtend<{
      aiEnabled?: boolean;
      aiConsent?: { version: string };
    }>();
  });
});

describe('the error bodies on the wire', () => {
  it('ai_unavailable carries its reason; conflict carries its refusal', () => {
    expectTypeOf<Extract<AiApiError, { code: 'ai_unavailable' }>>().toEqualTypeOf<{
      code: 'ai_unavailable';
      message: string;
      reason: AiUnavailableReason;
    }>();
    expectTypeOf<Extract<AiApiError, { code: 'conflict' }>>().toEqualTypeOf<{
      code: 'conflict';
      message: string;
      refusal: ProposalConflict;
    }>();
  });

  it('a refusal is a proposal refusal or an Undo refusal', () => {
    expectTypeOf<'stale' | 'moved_on' | 'follow_up_pending'>().toExtend<ProposalConflict>();
    expectTypeOf<UndoRefusal>().toExtend<ProposalConflict>();
  });
});

describe('what is sent to OpenAI', () => {
  // A field added here must come with a new disclosure version (@nett/core/ai-disclosure.ts).
  it('the category call sends the descriptor, direction, country, currency and categories only', () => {
    expectTypeOf<keyof CategoryDecisionRequest>().toEqualTypeOf<
      'descriptor' | 'direction' | 'country' | 'currency' | 'categories'
    >();
    expectTypeOf<CategoryDecisionRequest['country']>().toEqualTypeOf<'LK'>();
    expectTypeOf<keyof ModelCategory>().toEqualTypeOf<'ref' | 'name' | 'description'>();
  });

  it('the explanation call sends the words, the payment, a window, people, categories and facts only', () => {
    expectTypeOf<keyof ExplanationRequest>().toEqualTypeOf<
      | 'explanation'
      | 'followUps'
      | 'payment'
      | 'candidates'
      | 'people'
      | 'categories'
      | 'facts'
      | 'country'
      | 'currency'
    >();
    expectTypeOf<keyof ModelPayment>().toEqualTypeOf<'ref' | 'descriptor' | 'amount' | 'date'>();
    expectTypeOf<keyof ExplanationRequest['people'][number]>().toEqualTypeOf<'ref' | 'name'>();
    expectTypeOf<ExplanationRequest['facts']>().toEqualTypeOf<string[]>();
  });

  it('reads back the strict schema field for field', () => {
    expectTypeOf<keyof ExplanationOutput>().toEqualTypeOf<
      | 'understood'
      | 'category'
      | 'my_share'
      | 'shares'
      | 'link_transaction_ids'
      | 'new_cash_entries'
      | 'remember'
      | 'follow_up_question'
    >();
    expectTypeOf<keyof ExplanationOutput['shares'][number]>().toEqualTypeOf<
      'person' | 'amount' | 'relation' | 'settled_by_transaction_id' | 'settled_in_cash'
    >();
    expectTypeOf<keyof NonNullable<ExplanationOutput['remember']>>().toEqualTypeOf<
      'fact' | 'merchant' | 'people' | 'split_method'
    >();
  });
});

function rs(major: number): Money {
  return money(major * 100, LKR);
}

function person(personId: string, name: string): ProposalPerson {
  return { kind: 'existing', personId, name };
}

/**
 * The batch's acceptance example in the contract's types: Ama and Kamal each send 1,000 by
 * transfer and Nimal gives 1,000 in cash; the owner pays 4,000 for a server bill. (An older 1,000
 * transfer from Ama is in the window too; the proposal leaves it alone.)
 */
function acceptanceExample(): { explain: ExplainResult; confirm: ConfirmResult } {
  const [ama, kamal, nimal] = [
    person('p-ama', 'Ama'),
    person('p-kamal', 'Kamal'),
    person('p-nimal', 'Nimal'),
  ];
  const explain: ExplainResult = {
    proposalId: 'proposal-1',
    version: 1,
    understood: true,
    followUp: null,
    preview: [
      {
        kind: 'payment',
        transactionId: 't-bill',
        date: '2026-11-28',
        description: 'SAMPLE HOSTING',
        total: rs(4000),
        myShare: { categoryId: 'c-subscriptions', categoryName: 'Subscriptions', amount: rs(1000) },
        shares: [ama, kamal, nimal].map((p) => ({ person: p, amount: rs(1000), relation: 'already_paid' })),
      },
      {
        kind: 'repayment',
        transactionId: 't-ama',
        date: '2026-11-27',
        description: 'CEFT AMA',
        person: ama,
        amount: rs(1000),
      },
      {
        kind: 'repayment',
        transactionId: 't-kamal',
        date: '2026-11-29',
        description: 'CEFT KAMAL',
        person: kamal,
        amount: rs(1000),
      },
      {
        kind: 'cash',
        date: '2026-11-28',
        person: nimal,
        amount: rs(1000),
        direction: 'they_paid_me',
        accountId: 'a-cash',
        accountName: 'Cash',
      },
      ...[ama, kamal, nimal].map((p): ProposalDraft => ({
        kind: 'person_balance',
        person: p,
        change: zero(LKR),
      })),
    ],
    remember: {
      fact: 'Bills from SAMPLE HOSTING are split equally with Ama, Kamal and Nimal.',
      merchant: { key: 'SAMPLE HOSTING', label: 'Sample Hosting' },
      people: [ama, kamal, nimal],
      split: {
        category: { id: 'c-subscriptions', name: 'Subscriptions' },
        myWeight: 1,
        shares: [ama, kamal, nimal].map((p) => ({ person: p, weight: 1 })),
      },
    },
  };
  const confirm: ConfirmResult = {
    proposalId: 'proposal-1',
    created: [{ kind: 'cash', id: 't-cash-nimal' }],
    changed: [
      { kind: 'payment', transactionId: 't-bill' },
      { kind: 'repayment', transactionId: 't-ama' },
      { kind: 'repayment', transactionId: 't-kamal' },
    ],
    undo: { proposalId: 'proposal-1', version: 1 },
  };
  return { explain, confirm };
}

function personKey(p: ProposalPerson): string {
  return p.kind === 'existing' ? p.personId : p.key;
}

/** Each person's balance change, worked out from the drafts as docs/ai.md §5.5 defines them. */
function balanceChanges(preview: readonly ProposalDraft[]): Map<string, Money> {
  const parts = new Map<string, Money[]>();
  const put = (p: ProposalPerson, m: Money): void => {
    parts.set(personKey(p), [...(parts.get(personKey(p)) ?? []), m]);
  };
  for (const draft of preview) {
    if (draft.kind === 'payment') {
      for (const share of draft.shares) if (share.relation !== 'gift') put(share.person, share.amount);
    } else if (draft.kind === 'repayment') {
      put(draft.person, negate(draft.amount));
    } else if (draft.kind === 'cash') {
      put(draft.person, draft.direction === 'they_paid_me' ? negate(draft.amount) : draft.amount);
    }
  }
  return new Map([...parts].map(([key, list]) => [key, sumMoney(list, LKR)]));
}

/** The balance change each person_balance draft states. */
function statedChanges(preview: readonly ProposalDraft[]): Map<string, Money> {
  return new Map(
    preview.flatMap((d) => (d.kind === 'person_balance' ? [[personKey(d.person), d.change]] : [])),
  );
}

function onlyPayment(preview: readonly ProposalDraft[]): PaymentDraft {
  const payments = preview.filter((d): d is PaymentDraft => d.kind === 'payment');
  const [payment] = payments;
  if (payment === undefined || payments.length !== 1) throw new Error('expected exactly one payment draft');
  return payment;
}

/** What goes to the category: the owner's share, or nothing (zero) when there is no category line. */
function categoryAmount(payment: PaymentDraft): Money {
  return payment.myShare?.amount ?? zero(payment.total.currency);
}

function repaidTransactions(preview: readonly ProposalDraft[]): string[] {
  return preview.flatMap((d) => (d.kind === 'repayment' ? [d.transactionId] : []));
}

describe('the acceptance example, in the contract', () => {
  it('files 1,000 as the owner’s share and 3,000 as shares: 4,000 to the cent', () => {
    const payment = onlyPayment(acceptanceExample().explain.preview);
    expect(payment.myShare?.amount).toStrictEqual(money(100_000, LKR));
    const parts = [categoryAmount(payment), ...payment.shares.map((s) => s.amount)];
    expect(sumMoney(parts, LKR)).toStrictEqual(payment.total);
    expect(payment.total).toStrictEqual(money(400_000, LKR));
  });

  it('links the two transfers, adds one cash entry, and leaves the older transfer alone', () => {
    const { explain, confirm } = acceptanceExample();
    expect(repaidTransactions(explain.preview)).toStrictEqual(['t-ama', 't-kamal']);
    expect(explain.preview.filter((d) => d.kind === 'cash')).toHaveLength(1);
    expect(confirm.changed.map((c) => c.transactionId)).toStrictEqual(['t-bill', 't-ama', 't-kamal']);
    expect(confirm.created).toStrictEqual([{ kind: 'cash', id: 't-cash-nimal' }]);
  });

  it('states each person’s balance change as the drafts add up: everyone is settled', () => {
    const { preview } = acceptanceExample().explain;
    const stated = statedChanges(preview);
    expect(balanceChanges(preview)).toStrictEqual(stated);
    expect([...stated.values()]).toStrictEqual([zero(LKR), zero(LKR), zero(LKR)]);
  });

  it('offers an equal split for next time, ready to confirm and to undo by the version confirmed', () => {
    const { explain, confirm } = acceptanceExample();
    expect(explain.followUp).toBeNull();
    expect(explain.remember?.split?.shares.map((s) => s.weight)).toStrictEqual([1, 1, 1]);
    expect(explain.remember?.split?.myWeight).toBe(1);
    expect(confirm.undo).toStrictEqual({ proposalId: explain.proposalId, version: explain.version });
  });
});

describe('a payment made only for others', () => {
  it('has no category line when no share is a gift: myShare is null and the shares make the total', () => {
    const ama = person('p-ama', 'Ama');
    const payment: PaymentDraft = {
      kind: 'payment',
      transactionId: 't-tickets',
      date: '2026-11-30',
      description: 'SAMPLE TICKETS',
      total: rs(2500),
      myShare: null,
      shares: [{ person: ama, amount: rs(2500), relation: 'owes' }],
    };
    expect(categoryAmount(payment)).toStrictEqual(zero(LKR));
    expect(sumMoney([categoryAmount(payment), ...payment.shares.map((s) => s.amount)], LKR)).toStrictEqual(
      payment.total,
    );
    expect(balanceChanges([payment])).toStrictEqual(new Map([['p-ama', rs(2500)]]));
  });
});
