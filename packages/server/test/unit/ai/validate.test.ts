/**
 * What code checks before anything is shown (docs/ai.md §5.3-§5.5; ai/validate.ts, ai/drafts.ts):
 * the acceptance example's exact drafts, and each check's follow-up or refusal. Synthetic only.
 */
import { describe, expect, it } from 'vitest';
import { splitWeights } from '../../../src/ai/drafts.ts';
import { buildExplanationRequest } from '../../../src/ai/payload.ts';
import { validateExplanation } from '../../../src/ai/validate.ts';
import type { CandidateFacts, ValidationContext } from '../../../src/ai/validate.ts';
import type { ExplanationOutput } from '../../../src/contracts-ai-model.ts';
import type { PaymentDraft, ProposalDraft } from '../../../src/contracts-ai.ts';
import { NettError } from '../../../src/errors.ts';

const LKR = 'LKR';

function rs(major: number) {
  return { minor: major * 100, currency: LKR };
}

/**
 * The acceptance example: a Rs 4,000 server bill; Ama's and Kamal's Rs 1,000 transfers and an older
 * Rs 1,000 transfer from Ama in the window; Nimal in the person's list too.
 */
function context(overrides: Partial<ValidationContext> = {}): ValidationContext {
  const candidates: CandidateFacts[] = [
    { transactionId: 'id-t-ama', date: '2026-11-27', description: 'CEFT AMA', amountMinor: 100_000 },
    { transactionId: 'id-t-kamal', date: '2026-11-29', description: 'CEFT KAMAL', amountMinor: 100_000 },
    { transactionId: 'id-t-old', date: '2026-11-15', description: 'CEFT AMA', amountMinor: 100_000 },
  ];
  const { refs } = buildExplanationRequest({
    words: 'x',
    followUps: [],
    currency: LKR,
    payment: {
      transactionId: 'id-bill',
      descriptor: 'SAMPLE HOSTING',
      amountMinor: -400_000,
      date: '2026-11-28',
    },
    candidates: candidates.map((c) => ({
      transactionId: c.transactionId,
      descriptor: c.description,
      amountMinor: c.amountMinor,
      date: c.date,
    })),
    people: [
      { id: 'id-ama', name: 'Ama' },
      { id: 'id-kamal', name: 'Kamal' },
      { id: 'id-nimal', name: 'Nimal' },
    ],
    categories: [
      { id: 'id-subs', name: 'Subscriptions' },
      { id: 'id-food', name: 'Eating out' },
    ],
    facts: [],
    ownerName: null,
  });
  return {
    currency: LKR,
    payment: {
      transactionId: 'id-bill',
      date: '2026-11-28',
      description: 'SAMPLE HOSTING',
      amountMinor: -400_000,
    },
    candidates: new Map(candidates.map((c) => [c.transactionId, c])),
    refs,
    people: new Map([
      ['id-ama', 'Ama'],
      ['id-kamal', 'Kamal'],
      ['id-nimal', 'Nimal'],
    ]),
    categories: new Map([
      ['id-subs', 'Subscriptions'],
      ['id-food', 'Eating out'],
    ]),
    cash: { accountId: 'id-cash', name: 'Cash', currency: LKR },
    today: '2026-11-30',
    trackFrom: '2026-11-01',
    askedNames: [],
    merchant: { key: 'SAMPLE HOSTING', label: 'SAMPLE HOSTING' },
    ...overrides,
  };
}

type Share = ExplanationOutput['shares'][number];

function share(person: string, amount: string, extra: Partial<Share> = {}): Share {
  return {
    person,
    amount,
    relation: 'owes',
    settled_by_transaction_id: null,
    settled_in_cash: false,
    ...extra,
  };
}

const amaShare = (): Share =>
  share('p1', '1000.00', { relation: 'already_paid', settled_by_transaction_id: 't2' });
const kamalShare = (): Share =>
  share('p2', '1000.00', { relation: 'already_paid', settled_by_transaction_id: 't3' });
const nimalShare = (): Share => share('p3', '1000.00', { relation: 'already_paid', settled_in_cash: true });

/** The one payment draft among the drafts (throws when there isn't exactly one). */
function paymentOf(drafts: readonly ProposalDraft[]): PaymentDraft {
  const payments = drafts.filter((d): d is PaymentDraft => d.kind === 'payment');
  const [payment] = payments;
  if (payment === undefined || payments.length !== 1) throw new TypeError('expected one payment draft');
  return payment;
}

/** p1 Ama, p2 Kamal, p3 Nimal; t2 Ama's transfer, t3 Kamal's, t4 the older one; c1 Subscriptions. */
function acceptanceOutput(): ExplanationOutput {
  return {
    understood: true,
    category: 'c1',
    my_share: '1000.00',
    shares: [
      share('p1', '1000.00', { relation: 'already_paid', settled_by_transaction_id: 't2' }),
      share('p2', '1000.00', { relation: 'already_paid', settled_by_transaction_id: 't3' }),
      share('p3', '1000.00', { relation: 'already_paid', settled_in_cash: true }),
    ],
    link_transaction_ids: ['t2', 't3'],
    new_cash_entries: [{ person: 'p3', amount: '1000.00', date: null }],
    remember: {
      fact: 'Server bills are split equally with Ama, Kamal and Nimal.',
      merchant: 'SAMPLE HOSTING',
      people: ['p1', 'p2', 'p3'],
      split_method: 'equal',
    },
    follow_up_question: null,
  };
}

const ama = { kind: 'existing' as const, personId: 'id-ama', name: 'Ama' };
const kamal = { kind: 'existing' as const, personId: 'id-kamal', name: 'Kamal' };
const nimal = { kind: 'existing' as const, personId: 'id-nimal', name: 'Nimal' };

describe('the acceptance example', () => {
  it('builds exactly the previewed drafts, and leaves the older transfer alone', () => {
    const result = validateExplanation(acceptanceOutput(), context());
    expect(result.followUp).toBeNull();
    expect(result.understood).toBe(true);
    const expected: ProposalDraft[] = [
      {
        kind: 'payment',
        transactionId: 'id-bill',
        date: '2026-11-28',
        description: 'SAMPLE HOSTING',
        total: rs(4000),
        myShare: { categoryId: 'id-subs', categoryName: 'Subscriptions', amount: rs(1000) },
        shares: [ama, kamal, nimal].map((person) => ({
          person,
          amount: rs(1000),
          relation: 'already_paid' as const,
        })),
      },
      {
        kind: 'repayment',
        transactionId: 'id-t-ama',
        date: '2026-11-27',
        description: 'CEFT AMA',
        person: ama,
        amount: rs(1000),
      },
      {
        kind: 'repayment',
        transactionId: 'id-t-kamal',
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
        accountId: 'id-cash',
        accountName: 'Cash',
      },
      ...[ama, kamal, nimal].map((person): ProposalDraft => ({
        kind: 'person_balance',
        person,
        change: rs(0),
      })),
    ];
    expect(result.drafts).toStrictEqual(expected);
    expect(JSON.stringify(result.drafts)).not.toContain('id-t-old');
  });

  it('offers an equal split for the merchant, from code', () => {
    const { remember } = validateExplanation(acceptanceOutput(), context());
    expect(remember).toStrictEqual({
      fact: 'Server bills are split equally with Ama, Kamal and Nimal.',
      merchant: { key: 'SAMPLE HOSTING', label: 'SAMPLE HOSTING' },
      people: [ama, kamal, nimal],
      split: {
        category: { id: 'id-subs', name: 'Subscriptions' },
        myWeight: 1,
        shares: [ama, kamal, nimal].map((person) => ({ person, weight: 1 })),
      },
    });
  });
});

function refused(output: ExplanationOutput, ctx = context()): NettError {
  try {
    validateExplanation(output, ctx);
  } catch (error) {
    if (error instanceof NettError) return error;
    throw error;
  }
  throw new Error('expected a refusal');
}

describe('refs the request never sent are refused, never guessed', () => {
  it.each([
    ['a category', { category: 'c9' }],
    ['a payment as a link', { link_transaction_ids: ['t9'] }],
    [
      'the payment itself as a settlement',
      { shares: [share('p1', '3000.00', { relation: 'already_paid', settled_by_transaction_id: 't1' })] },
    ],
    ['a person', { shares: [share('p9', '3000.00')] }],
    ['a payment ref as a category', { category: 't2' }],
  ] satisfies [string, Partial<ExplanationOutput>][])('%s', (_what, change) => {
    const error = refused({ ...acceptanceOutput(), ...change });
    expect(error.code).toBe('invalid_input');
  });
});

function withSaman(): ExplanationOutput {
  return {
    ...acceptanceOutput(),
    shares: [amaShare(), kamalShare(), share('Saman', '1000.00')],
    new_cash_entries: [],
  };
}

describe('follow-ups', () => {
  it('asks who a new name is, and keeps the preview so far', () => {
    const first = validateExplanation(withSaman(), context());
    expect(first.followUp).toMatchObject({ kind: 'new_person', about: 'Saman' });
    expect(first.followUp?.question).toContain('Who is Saman?');
    expect(first.drafts.some((d) => d.kind === 'new_person')).toBe(true);
  });

  it('accepts a new name once a follow-up has asked about it', () => {
    const second = validateExplanation(withSaman(), context({ askedNames: ['saman'] }));
    expect(second.followUp).toBeNull();
    expect(second.drafts[0]).toStrictEqual({ kind: 'new_person', key: 'new:1', name: 'Saman' });
    expect(paymentOf(second.drafts).shares[2]?.person).toStrictEqual({
      kind: 'new',
      key: 'new:1',
      name: 'Saman',
    });
  });

  it('reads a name already in the list as that person, whatever its case', () => {
    const output: ExplanationOutput = {
      ...acceptanceOutput(),
      shares: [amaShare(), kamalShare(), share('nimal', '1000.00')],
      new_cash_entries: [],
    };
    const result = validateExplanation(output, context());
    expect(result.followUp).toBeNull();
  });

  it('asks for the amounts, with both totals, when the shares don’t add up', () => {
    const result = validateExplanation({ ...acceptanceOutput(), my_share: '500.00' }, context());
    expect(result.followUp?.kind).toBe('amounts');
    expect(result.followUp?.question).toContain('Rs 3,500.00');
    expect(result.followUp?.question).toContain('Rs 4,000.00');
    expect(result.drafts).toStrictEqual([]);
  });

  it('asks when an amount has more decimals than the currency', () => {
    const result = validateExplanation({ ...acceptanceOutput(), my_share: '1000.005' }, context());
    expect(result.followUp?.kind).toBe('amounts');
  });

  it('asks when a transfer does not match the share it settles', () => {
    const output = acceptanceOutput();
    const result = validateExplanation(
      {
        ...output,
        my_share: '500.00',
        shares: [
          share('p1', '1500.00', { relation: 'already_paid', settled_by_transaction_id: 't2' }),
          ...output.shares.slice(1),
        ],
      },
      context(),
    );
    expect(result.followUp?.kind).toBe('amounts');
    expect(result.followUp?.question).toContain('doesn’t match'.replace('’', "'"));
  });

  it('asks when one transfer settles two shares', () => {
    const output = acceptanceOutput();
    const result = validateExplanation(
      {
        ...output,
        shares: [
          amaShare(),
          share('p2', '1000.00', { relation: 'already_paid', settled_by_transaction_id: 't2' }),
          nimalShare(),
        ],
      },
      context(),
    );
    expect(result.followUp?.kind).toBe('amounts');
    expect(result.followUp?.question).toContain('only one share');
  });

  it('asks how someone paid back when a settled share names no settlement, or two', () => {
    const output = acceptanceOutput();
    for (const extra of [
      { relation: 'already_paid' as const },
      { relation: 'already_paid' as const, settled_by_transaction_id: 't3', settled_in_cash: true },
      { relation: 'owes' as const, settled_by_transaction_id: 't3' },
    ]) {
      const result = validateExplanation(
        {
          ...output,
          shares: [amaShare(), share('p2', '1000.00', extra), nimalShare()],
        },
        context(),
      );
      expect(result.followUp?.kind).toBe('owes_or_gift');
    }
  });

  it('asks when cash does not match the share, or pays back no share', () => {
    const mismatch = validateExplanation(
      { ...acceptanceOutput(), new_cash_entries: [{ person: 'p3', amount: '500.00', date: null }] },
      context(),
    );
    expect(mismatch.followUp?.kind).toBe('amounts');
    const stray = validateExplanation(
      {
        ...acceptanceOutput(),
        new_cash_entries: [
          { person: 'p3', amount: '1000.00', date: null },
          { person: 'p1', amount: '200.00', date: null },
        ],
      },
      context(),
    );
    expect(stray.followUp?.kind).toBe('amounts');
  });

  it('asks when the cash day is after today or before Nett counts', () => {
    for (const date of ['2026-12-25', '2026-10-01', 'yesterday']) {
      const result = validateExplanation(
        { ...acceptanceOutput(), new_cash_entries: [{ person: 'p3', amount: '1000.00', date }] },
        context(),
      );
      expect(result.followUp?.kind).toBe('unclear');
    }
  });

  it('asks for the category when something goes to one and none was named', () => {
    const result = validateExplanation({ ...acceptanceOutput(), category: null }, context());
    expect(result.followUp?.kind).toBe('unclear');
  });

  it('asks when the same person appears twice', () => {
    const output = acceptanceOutput();
    const result = validateExplanation(
      { ...output, shares: [amaShare(), share('p1', '1000.00'), nimalShare()] },
      context(),
    );
    expect(result.followUp?.kind).toBe('amounts');
  });

  it('shows the model’s own question last, cut and plain, and keeps the drafts', () => {
    const result = validateExplanation(
      { ...acceptanceOutput(), follow_up_question: `  Was\nthis for work? ${'x'.repeat(300)}` },
      context(),
    );
    expect(result.followUp?.kind).toBe('unclear');
    expect(result.followUp?.question.startsWith('Was this for work?')).toBe(true);
    expect(result.followUp?.question.length).toBeLessThanOrEqual(200);
    expect(result.drafts.length).toBeGreaterThan(0);
    expect(result.remember).toBeNull();
  });

  it('shows nothing when the model did not understand, with its question if it asked one', () => {
    const result = validateExplanation(
      { ...acceptanceOutput(), understood: false, follow_up_question: 'Who paid?' },
      context(),
    );
    expect(result).toStrictEqual({
      understood: false,
      drafts: [],
      followUp: { kind: 'unclear', question: 'Who paid?', about: null },
      remember: null,
    });
  });
});

describe('the rest of §5.3', () => {
  it('refuses cash when the cash wallet is in another currency', () => {
    const error = refused(
      acceptanceOutput(),
      context({ cash: { accountId: 'id-cash', name: 'Cash', currency: 'USD' } }),
    );
    expect(error.code).toBe('invalid_input');
  });

  it('files gifts with the owner’s share', () => {
    const gift = validateExplanation(
      {
        ...acceptanceOutput(),
        my_share: '0.00',
        shares: [share('p1', '2000.00', { relation: 'gift' }), share('p2', '2000.00')],
        link_transaction_ids: [],
        new_cash_entries: [],
        remember: null,
      },
      context(),
    );
    expect(paymentOf(gift.drafts).myShare).toStrictEqual({
      categoryId: 'id-subs',
      categoryName: 'Subscriptions',
      amount: rs(0),
    });
    expect(gift.drafts.filter((d) => d.kind === 'person_balance')).toStrictEqual([
      { kind: 'person_balance', person: kamal, change: rs(2000) },
    ]);
  });

  it('has no category line when only others were paid for', () => {
    const others = validateExplanation(
      {
        ...acceptanceOutput(),
        category: null,
        my_share: '0.00',
        shares: [share('p1', '4000.00')],
        link_transaction_ids: [],
        new_cash_entries: [],
        remember: null,
      },
      context(),
    );
    expect(paymentOf(others.drafts).myShare).toBeNull();
  });

  it('keeps a fixed-amount split, or one about no merchant, as a plain fact', () => {
    const fixed = validateExplanation(
      {
        ...acceptanceOutput(),
        remember: { ...acceptanceOutput().remember!, split_method: 'fixed_amounts' },
      } satisfies ExplanationOutput,
      context(),
    );
    expect(fixed.remember?.split).toBeNull();
    const noMerchant = validateExplanation(acceptanceOutput(), context({ merchant: null }));
    expect(noMerchant.remember).toMatchObject({ merchant: null, split: null });
  });
});

describe('split weights', () => {
  it.each([
    ['equal', 100_000, [100_000, 100_000], { myWeight: 1, weights: [1, 1] }],
    ['equal', 133_334, [133_333, 133_333], { myWeight: 1, weights: [1, 1] }],
    ['equal', 0, [100_000, 100_000], { myWeight: 0, weights: [1, 1] }],
    ['equal', 100_000, [200_000], null],
    ['same_proportions', 100_000, [200_000], { myWeight: 1, weights: [2] }],
    ['same_proportions', 1, [100_000], null],
    ['fixed_amounts', 1, [1], null],
    ['none', 1, [1], null],
  ] as const)('%s of %i and %j is %j', (method, myMinor, shares, expected) => {
    expect(splitWeights(method, { myMinor, shares })).toStrictEqual(expected);
  });
});
