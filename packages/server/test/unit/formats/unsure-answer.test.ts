/**
 * The reading a person's answer to an unsure bank text makes (D-132): the kind the wording gave
 * decides what posts, so an ATM wording answered "out" is a cash withdrawal, never a purchase.
 */
import { describe, expect, it } from 'vitest';
import { answeredReading } from '../../../src/formats/unsure-sms.ts';

const AT = '2026-11-16T12:00:00+05:30';
const AMOUNT = { minor: 500_000, currency: 'LKR' };

describe('answeredReading', () => {
  it.each([
    {
      name: 'an ATM wording answered out',
      smsKind: 'atm_withdrawal',
      direction: 'out',
      merchant: 'SAMPLE ATM KANDY',
      type: 'atm_withdrawal',
    },
    {
      name: 'a purchase answered out',
      smsKind: 'card_purchase',
      direction: 'out',
      merchant: 'SAMPLE CAFE',
      type: 'card_purchase',
    },
    {
      name: 'an out answer with no merchant',
      smsKind: null,
      direction: 'out',
      merchant: null,
      type: 'transfer_out',
    },
    {
      name: 'any answer in',
      smsKind: 'atm_withdrawal',
      direction: 'in',
      merchant: 'SAMPLE ATM KANDY',
      type: 'account_credit',
    },
  ] as const)('reads $name as $type', ({ smsKind, direction, merchant, type }) => {
    const answer = {
      kind: 'post',
      direction,
      accountId: 'a',
      amount: AMOUNT,
      date: '2026-11-16',
      merchant,
    } as const;
    expect(answeredReading(answer, AT, smsKind).type).toBe(type);
  });
});
