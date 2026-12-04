import { describe, expect, it } from 'vitest';
import { NettError } from '@nett/server/errors.ts';
import { toUiError, uiError } from '@/lib/ui-error';
import { UNDO_FAILED_TITLE, undoFeedback } from './undo.ts';

const ID = '11111111-1111-4111-8111-111111111111';

describe('undoFeedback', () => {
  it('says it was undone and that the entry stays in history', () => {
    expect(undoFeedback({ ok: true, data: { transactionId: ID, voided: true } })).toStrictEqual({
      title: 'Undone',
      description: 'It stays in your history as void.',
      next: 'none',
    });
  });

  it('says the same for a retried Undo the server had already done', () => {
    expect(undoFeedback({ ok: true, data: { transactionId: ID, voided: false } }).title).toBe('Undone');
  });

  it('gives the reason a refusal names, and offers the entry instead of a retry', () => {
    const refusal = new NettError('conflict', 'A bank message was matched to it, so it stays.');
    const error = toUiError(refusal, {}, (e) => ({ title: UNDO_FAILED_TITLE, message: e.message }));
    expect(undoFeedback({ ok: false, error })).toStrictEqual({
      title: UNDO_FAILED_TITLE,
      description: 'A bank message was matched to it, so it stays.',
      next: 'view',
    });
  });

  it('offers Try again only when trying again can help', () => {
    expect(undoFeedback({ ok: false, error: uiError('unexpected') }).next).toBe('retry');
    expect(undoFeedback({ ok: false, error: uiError('rate_limited') }).next).toBe('retry');
    expect(undoFeedback({ ok: false, error: uiError('not_found') })).toMatchObject({
      title: UNDO_FAILED_TITLE,
      next: 'none',
    });
    expect(undoFeedback({ ok: false, error: uiError('invalid_input') }).next).toBe('none');
  });
});
