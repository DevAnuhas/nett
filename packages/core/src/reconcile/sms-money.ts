/** SMS that move money (ARCHITECTURE.md §5.1 step 5): purchases, ATM, credits, transfers out. */
import { atmWithdrawal, movement } from '../ledger/drafts.ts';
import { categorizeQuestion, feePatternQuestion, transferOrSpendQuestion } from '../questions/drafts.ts';
import { classificationOrigin, classify, CONFIDENCE } from '../rules/classify.ts';
import type { PlaceRef } from '../types.ts';
import { byId, categoryGuess, classifiedDraft, incomeFor, moneyInSignals } from './actions.ts';
import { foldedFee } from './fees.ts';
import { declinesRetriedBy, findJoin, findPair, localAmount, smsDate, smsMeta } from './sms-kit.ts';
import type { ActionableSms, SmsPlan, SmsPlanInput } from './sms-types.ts';
import type { PlaceInfo, PlannedQuestion, PlannedTxn } from './types.ts';

const role = (r: Extract<PlaceRef, { by: 'role' }>['role']): PlaceRef => ({ by: 'role', role: r });

function created(txn: Omit<PlannedTxn, 'rowSeq'>): PlannedTxn {
  return { rowSeq: null, ...txn };
}

type Purchase = Extract<ActionableSms, { type: 'card_purchase' }>;

export function planPurchase(input: SmsPlanInput, place: PlaceInfo, sms: Purchase): SmsPlan {
  const local = localAmount(input, place, sms.amount);
  if (local === null) return { kind: 'ignored', reason: 'no_fx_rate' };
  if (local.minor <= 0) return { kind: 'ignored', reason: 'zero_amount' };
  const linkDeclineEventIds = declinesRetriedBy(input, {
    placeId: place.id,
    merchant: sms.merchant,
    amount: sms.amount,
    occurredAt: sms.occurredAt,
  });
  const join = findJoin(input, sms, { minor: local.minor, fx: local.original !== null });
  if (join) {
    return {
      kind: 'join',
      transactionId: join.transactionId,
      lineId: join.lineId,
      moveToPlace: join.onUnassigned,
      merchant: join.merchant ?? sms.merchant,
      occurredAt: sms.occurredAt,
      original: local.original,
      fxRatePpm: local.original === null ? null : input.fxRatePpm,
      linkDeclineEventIds,
    };
  }
  const ctx = input.context;
  const c = classify(
    {
      accountId: place.id,
      direction: 'debit',
      amountMinor: local.minor,
      merchant: sms.merchant,
      description: sms.merchantRaw,
    },
    ctx.classify,
  );
  const base = smsMeta(input, {
    occurredAt: sms.occurredAt,
    description: sms.merchantRaw,
    merchant: sms.merchant,
    confidence: c.source === 'none' ? CONFIDENCE.unknown : c.confidence,
  });
  const meta = {
    ...base,
    original: local.original,
    fxRatePpm: local.original === null ? null : input.fxRatePpm,
    projectId: c.projectId,
    ruleId: c.source === 'rule' ? c.ruleId : null,
  };
  const leg = { place: byId(place.id) };
  if (c.source !== 'none') {
    const draft = classifiedDraft({
      meta: { ...meta, classifiedVia: classificationOrigin(c, ctx.classify) },
      leg,
      signedAmount: -local.minor,
      currency: place.currency,
      action: c.action,
    });
    return {
      kind: 'create',
      txn: created({
        draft,
        questions: [],
        appliedRuleIds: c.appliedRuleIds,
        templateId: c.source === 'template' ? c.templateId : null,
      }),
      linkDeclineEventIds,
    };
  }
  const draft = movement({
    meta,
    kind: 'purchase',
    leg,
    signedAmount: -local.minor,
    currency: place.currency,
    counter: { kind: 'place', place: role('uncategorised') },
  });
  const question = categorizeQuestion({
    env: ctx.env,
    subject: { kind: 'new' },
    facts: {
      amount: { minor: local.minor, currency: place.currency },
      direction: 'out',
      date: base.purchaseDate,
      counterparty: sms.merchant,
      preposition: 'at',
      placeName: place.name,
    },
    pool: ctx.pool,
    guess: categoryGuess({
      merchant: sms.merchant,
      history: ctx.classify.history.get(sms.merchant),
      pool: ctx.pool,
      direction: 'debit',
    }),
    placeId: place.id,
  });
  return {
    kind: 'create',
    txn: created({
      draft,
      questions: [{ draft: question }],
      appliedRuleIds: c.appliedRuleIds,
      templateId: null,
    }),
    linkDeclineEventIds,
  };
}

export function planAtm(
  input: SmsPlanInput,
  place: PlaceInfo,
  sms: Extract<ActionableSms, { type: 'atm_withdrawal' }>,
): SmsPlan {
  const local = localAmount(input, place, sms.amount);
  if (local === null) return { kind: 'ignored', reason: 'no_fx_rate' };
  const fee = sms.feeFolded ? foldedFee(local.minor, input.context.fees) : ({ kind: 'none' } as const);
  const meta = smsMeta(input, {
    occurredAt: sms.occurredAt,
    description: `ATM ${sms.location}`,
    merchant: null,
    confidence: CONFIDENCE.builtin,
  });
  const draft = atmWithdrawal({
    meta: { ...meta, original: local.original, fxRatePpm: local.original === null ? null : input.fxRatePpm },
    from: { place: byId(place.id) },
    amount: local.minor,
    feeMinor: fee.kind === 'split' ? fee.feeMinor : 0,
    currency: place.currency,
  });
  const questions: PlannedQuestion[] =
    fee.kind === 'ask'
      ? [
          {
            draft: feePatternQuestion({
              env: input.context.env,
              subject: { kind: 'new' },
              bankCode: input.bankCode,
              placeName: place.name,
              amount: { minor: local.minor, currency: place.currency },
              remainderMinor: fee.remainderMinor,
              date: meta.purchaseDate,
            }),
          },
        ]
      : [];
  return {
    kind: 'create',
    txn: created({ draft, questions, appliedRuleIds: [], templateId: null }),
    linkDeclineEventIds: [],
  };
}

type Credit = Extract<ActionableSms, { type: 'account_credit' }>;
type TransferOut = Extract<ActionableSms, { type: 'transfer_out' }>;

/**
 * Money in or a transfer out: own-transfer pair -> rules -> (in) income profile -> Unidentified +
 * transfer_or_spend question. A person who owes exactly this amount is that question's best guess,
 * never settled automatically: an SMS names no payer (D-025).
 */
export function planTransferish(input: SmsPlanInput, place: PlaceInfo, sms: Credit | TransferOut): SmsPlan {
  const local = localAmount(input, place, sms.amount);
  if (local === null) return { kind: 'ignored', reason: 'no_fx_rate' };
  const incoming = sms.type === 'account_credit';
  const signed = incoming ? local.minor : -local.minor;
  const date = smsDate(input, sms.occurredAt);
  const pair = findPair(input, place, signed, date);
  if (pair) {
    return {
      kind: 'pair',
      transactionId: pair.transactionId,
      lineId: pair.lineId,
      resolveQuestionIds: [...pair.openQuestionIds],
    };
  }
  const ctx = input.context;
  const description = incoming ? sms.channel : (sms.reference ?? 'Funds transfer');
  const c = classify(
    {
      accountId: place.id,
      direction: incoming ? 'credit' : 'debit',
      amountMinor: local.minor,
      merchant: null,
      description,
    },
    ctx.classify,
  );
  const meta = {
    ...smsMeta(input, {
      occurredAt: sms.occurredAt,
      description,
      merchant: null,
      confidence: CONFIDENCE.rule,
    }),
    projectId: c.projectId,
    ruleId: c.source === 'rule' ? c.ruleId : null,
  };
  const leg = { place: byId(place.id) };
  const plan = (
    draft: PlannedTxn['draft'],
    questions: PlannedQuestion[] = [],
    appliedRuleIds: string[] = [],
  ): SmsPlan => ({
    kind: 'create',
    txn: created({
      draft,
      questions,
      appliedRuleIds,
      templateId: c.source === 'template' ? c.templateId : null,
    }),
    linkDeclineEventIds: [],
  });
  if (c.source !== 'none') {
    return plan(
      classifiedDraft({
        meta: { ...meta, confidence: c.confidence, classifiedVia: classificationOrigin(c, ctx.classify) },
        leg,
        signedAmount: signed,
        currency: place.currency,
        action: c.action,
      }),
      [],
      c.appliedRuleIds,
    );
  }
  if (incoming) {
    const income = incomeFor(description, local.minor, ctx.incomeProfiles);
    if (income) {
      return plan(
        movement({
          meta: { ...meta, confidence: CONFIDENCE.income },
          kind: 'income',
          leg,
          signedAmount: signed,
          currency: place.currency,
          counter: { kind: 'place', place: byId(income.accountId) },
        }),
      );
    }
  }
  const draft = movement({
    meta: { ...meta, confidence: CONFIDENCE.unknown },
    kind: 'transfer',
    leg,
    signedAmount: signed,
    currency: place.currency,
    counter: { kind: 'place', place: role('unidentified') },
  });
  const question = transferOrSpendQuestion({
    env: ctx.env,
    subject: { kind: 'new' },
    facts: {
      amount: { minor: local.minor, currency: place.currency },
      direction: incoming ? 'in' : 'out',
      date,
      counterparty: incoming ? null : (sms.reference ?? null),
      preposition: 'to',
      placeName: place.name,
    },
    pool: ctx.pool,
    placeId: place.id,
    ...(incoming
      ? { moneyIn: moneyInSignals(ctx, { description, amount: local.minor, date, placeId: place.id }) }
      : {
          guess: categoryGuess({
            merchant: sms.reference ?? null,
            history: undefined,
            pool: ctx.pool,
            direction: 'debit',
          }),
        }),
  });
  return plan(draft, [{ draft: question }]);
}
