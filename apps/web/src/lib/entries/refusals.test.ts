import { describe, expect, it } from 'vitest';
import { NettError } from '@nett/server/errors.ts';
import { explainRefusal, toUiError } from '@/lib/ui-error';
import {
  afterEntryWrite,
  anywayInput,
  explainEntryRefusal,
  explainFutureDate,
  FUTURE_DATE,
} from './refusals.ts';

const explain = explainFutureDate('Not added');

describe('explainFutureDate', () => {
  it('says a future day plainly, under the sheet’s own title', () => {
    const refused = new NettError('invalid_input', "the date can't be in the future", {
      field: 'date',
      reason: 'future',
    });
    expect(toUiError(refused, {}, explain)).toMatchObject({
      code: 'invalid_input',
      title: 'Not added',
      message: FUTURE_DATE,
    });
  });

  it('names a likely bank feed duplicate in the server’s words, so Add can offer Add anyway', () => {
    const duplicate = new NettError('conflict', 'This may already be in the bank feed.', {
      refusal: 'bank_feed_duplicate',
      transactionIds: ['t1'],
    });
    expect(toUiError(duplicate, {}, explainEntryRefusal('Not added'))).toStrictEqual({
      code: 'conflict',
      title: 'Not added',
      message: 'This may already be in the bank feed.',
      retryable: true,
      refusal: 'bank_feed_duplicate',
    });
    const future = new NettError('invalid_input', 'x', { field: 'date', reason: 'future' });
    expect(toUiError(future, {}, explainEntryRefusal('Not added'))).toStrictEqual({
      code: 'invalid_input',
      title: 'Not added',
      message: FUTURE_DATE,
      retryable: false,
    });
    const otherConflict = new NettError('conflict', 'internal', { refusal: 'bank_message' });
    expect(toUiError(otherConflict, {}, explainEntryRefusal('Not added')).refusal).toBeUndefined();
  });

  it('gives a savings move the bank feed may already have the server’s words, not "already answered"', () => {
    const duplicate = new NettError('conflict', 'This transfer may already be in the bank feed.', {
      refusal: 'bank_feed_duplicate',
    });
    const overrides = { conflict: { title: 'Already answered', message: 'Answered somewhere else.' } };
    expect(toUiError(duplicate, overrides, explainRefusal('bank_feed_duplicate', 'Not moved'))).toMatchObject(
      {
        title: 'Not moved',
        message: 'This transfer may already be in the bank feed.',
      },
    );
    expect(
      toUiError(new NettError('conflict', 'x'), overrides, explainRefusal('bank_feed_duplicate', 'Not moved'))
        .title,
    ).toBe('Already answered');
  });

  it('keeps the generic copy for any other refusal, a malformed date included', () => {
    const malformed = new NettError('invalid_input', 'dates are YYYY-MM-DD');
    expect(toUiError(malformed, {}, explain).title).toBe('Check the details');
    const other = new NettError('conflict', 'x', { field: 'date', reason: 'future' });
    expect(toUiError(other, {}, explain).title).toBe('Already changed');
  });
});

describe('explainEntryRefusal', () => {
  it('names a likely bank feed duplicate under Settle up’s title too, so it can offer Settle anyway', () => {
    const duplicate = new NettError(
      'conflict',
      'This may already be in the bank feed: Rs 10.00 in on 3 Dec.',
      {
        refusal: 'bank_feed_duplicate',
        transactionIds: ['t1'],
      },
    );
    expect(toUiError(duplicate, {}, explainEntryRefusal("That didn't work"))).toStrictEqual({
      code: 'conflict',
      title: "That didn't work",
      message: 'This may already be in the bank feed: Rs 10.00 in on 3 Dec.',
      retryable: true,
      refusal: 'bank_feed_duplicate',
    });
  });
});

describe('anywayInput', () => {
  const settle = {
    personId: 'p',
    amount: { minor: 1000, currency: 'LKR' },
    direction: 'they_paid_me' as const,
    accountId: 'a',
  };

  it('sends the same entry again with confirmNotDuplicate after a likely bank feed duplicate', () => {
    expect(anywayInput({ refusal: 'bank_feed_duplicate' }, settle)).toStrictEqual({
      ...settle,
      confirmNotDuplicate: true,
    });
  });

  it('offers nothing for any other refusal, or none', () => {
    expect(anywayInput({ refusal: 'bank_message' }, settle)).toBeNull();
    expect(anywayInput({}, settle)).toBeNull();
  });
});

describe('afterEntryWrite', () => {
  const input = {
    personId: 'p',
    amount: { minor: 1000, currency: 'LKR' },
    direction: 'they_paid_me' as const,
  };
  const duplicate = {
    code: 'conflict' as const,
    title: "That didn't work",
    message: 'This may already be in the bank feed.',
    retryable: true,
    refusal: 'bank_feed_duplicate',
  };
  const other = {
    code: 'unexpected' as const,
    title: 'Something went wrong',
    message: 'Try again.',
    retryable: true,
  };

  it('is done with the data when the write went through', () => {
    expect(afterEntryWrite({ ok: true, data: 'saved' }, input)).toStrictEqual({
      kind: 'done',
      data: 'saved',
    });
  });

  it('offers "… anyway" for a likely bank feed duplicate, resending the same entry with the flag', () => {
    expect(afterEntryWrite({ ok: false, error: duplicate }, input)).toStrictEqual({
      kind: 'anyway',
      error: duplicate,
      resend: { ...input, confirmNotDuplicate: true },
    });
  });

  it('shows any other refusal as a problem and resends nothing', () => {
    expect(afterEntryWrite({ ok: false, error: other }, input)).toStrictEqual({
      kind: 'problem',
      error: other,
    });
  });
});
