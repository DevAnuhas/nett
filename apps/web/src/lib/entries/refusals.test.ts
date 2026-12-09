import { describe, expect, it } from 'vitest';
import { NettError } from '@nett/server/errors.ts';
import { toUiError } from '@/lib/ui-error';
import { explainAddRefusal, explainFutureDate, FUTURE_DATE } from './refusals.ts';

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
    expect(toUiError(duplicate, {}, explainAddRefusal('Not added'))).toStrictEqual({
      code: 'conflict',
      title: 'Not added',
      message: 'This may already be in the bank feed.',
      retryable: true,
      refusal: 'bank_feed_duplicate',
    });
    const future = new NettError('invalid_input', 'x', { field: 'date', reason: 'future' });
    expect(toUiError(future, {}, explainAddRefusal('Not added'))).toStrictEqual({
      code: 'invalid_input',
      title: 'Not added',
      message: FUTURE_DATE,
      retryable: false,
    });
    const otherConflict = new NettError('conflict', 'internal', { refusal: 'bank_message' });
    expect(toUiError(otherConflict, {}, explainAddRefusal('Not added')).refusal).toBeUndefined();
  });

  it('keeps the generic copy for any other refusal, a malformed date included', () => {
    const malformed = new NettError('invalid_input', 'dates are YYYY-MM-DD');
    expect(toUiError(malformed, {}, explain).title).toBe('Check the details');
    const other = new NettError('conflict', 'x', { field: 'date', reason: 'future' });
    expect(toUiError(other, {}, explain).title).toBe('Already changed');
  });
});
