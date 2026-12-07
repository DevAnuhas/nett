import { parseSampathSms } from '@nett/core/parsers/banks/sampath/sms.ts';
import { planSms } from '@nett/core/reconcile/index.ts';
import { describe, expect, it } from 'vitest';
import { context, SAMPATH } from '../../../../core/test/reconcile/fixtures.ts';
import { descriptorForModel } from '../../../src/ai/explain-subject.ts';
import { buildExplanationRequest } from '../../../src/ai/payload.ts';
import type { PaymentFacts } from '../../../src/ai/payload.ts';

function sampathPaymentFromNote(note: string): PaymentFacts & { description: string } {
  const parsed = parseSampathSms({
    sender: 'SampathBank',
    text: `LKR 1,500.00 debited from AC **0001 for Funds Transfer ${note} 05/11/2026 09:00:12`,
    receivedAt: '2026-11-05T03:31:00Z',
    timeZone: 'Asia/Colombo',
  });
  if (parsed.type !== 'transfer_out') throw new Error('expected a synthetic funds transfer');
  const plan = planSms({
    parsed,
    bankCode: 'sampath',
    bankName: 'Sampath',
    receivedAt: '2026-11-05T03:31:00Z',
    timeZone: 'Asia/Colombo',
    originalId: 'sample-original',
    place: { id: SAMPATH, name: 'Sampath', kind: 'bank', currency: 'LKR', bankCode: 'sampath' },
    routeCandidates: [],
    fxRatePpm: null,
    joinCandidates: [],
    clearing: [],
    openAuths: [],
    recentPurchases: [],
    recentDeclines: [],
    context: context(),
  });
  if (plan.kind !== 'create') throw new Error('expected a new synthetic transfer');
  const { draft } = plan.txn;
  const descriptor = descriptorForModel({ ...draft, merchant: draft.merchant ?? null });
  return {
    transactionId: 'sample-transfer',
    descriptor,
    amountMinor: -parsed.amount.minor,
    date: draft.purchaseDate,
    description: draft.description,
  };
}

describe('redaction across the Sampath transfer and model path', () => {
  it.each(['CEFT TO *567', 'CEFT TO X567', 'CEFT TO 5678', 'CEFT 5678', 'X567', '5678', '#567', 'A9C7D2'])(
    'omits %s from the model request after parsing and planning',
    (note) => {
      const planned = sampathPaymentFromNote(note);
      expect(planned.description).toBe(note);
      const built = buildExplanationRequest({
        words: 'I split the payment',
        followUps: [],
        currency: 'LKR',
        payment: planned,
        candidates: [],
        people: [],
        categories: [],
        facts: [],
        ownerName: null,
      });
      expect(built.request.payment.descriptor).toBe('Bank transfer');
      expect(built.request.payment.amount).toBe('-1500.00');
    },
  );
});
