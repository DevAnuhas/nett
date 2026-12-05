/**
 * The `ai_unavailable` error (errors.ts, docs/ai.md §9): the agreed reasons, and the one way the
 * reason travels (`detail.reason`), which the app API reads for its 409 body.
 */
import { describe, expect, expectTypeOf, it } from 'vitest';
import { AI_UNAVAILABLE_REASONS, NettError, aiUnavailable, aiUnavailableReason } from '../../src/errors.ts';
import type { AiUnavailableReason, NettErrorCode } from '../../src/errors.ts';

describe('the reasons ai_unavailable carries', () => {
  it('is exactly the four reasons agreed with the iPhone side', () => {
    expect(AI_UNAVAILABLE_REASONS).toStrictEqual(['off', 'cap', 'outage', 'timeout']);
    expectTypeOf<AiUnavailableReason>().toEqualTypeOf<'off' | 'cap' | 'outage' | 'timeout'>();
  });

  it('is a NettErrorCode', () => {
    expectTypeOf<'ai_unavailable'>().toExtend<NettErrorCode>();
  });
});

describe('aiUnavailable', () => {
  it.each(AI_UNAVAILABLE_REASONS)('raises ai_unavailable carrying %s in its detail', (reason) => {
    const error = aiUnavailable(reason);
    expect(error).toBeInstanceOf(NettError);
    expect(error.code).toBe('ai_unavailable');
    expect(error.detail).toStrictEqual({ reason });
    expect(aiUnavailableReason(error)).toBe(reason);
  });

  it('says each reason in its own words, and always offers the answers', () => {
    const messages = AI_UNAVAILABLE_REASONS.map((reason) => aiUnavailable(reason).message);
    expect(new Set(messages).size).toBe(AI_UNAVAILABLE_REASONS.length);
    for (const message of messages) {
      expect(message).toContain('Choose an answer instead');
      expect(message).not.toMatch(/\bnett\b/u);
    }
  });

  it('never tells the person about Nett’s spending when the cap is reached', () => {
    expect(aiUnavailable('cap').message).not.toMatch(/cap|limit|spend|budget|cost/iu);
  });
});

describe('aiUnavailableReason', () => {
  it('is null for any other error', () => {
    expect(aiUnavailableReason(new NettError('conflict', 'x', { reason: 'off' }))).toBeNull();
    expect(aiUnavailableReason(new Error('off'))).toBeNull();
    expect(aiUnavailableReason({ code: 'ai_unavailable', detail: { reason: 'off' } })).toBeNull();
    expect(aiUnavailableReason(null)).toBeNull();
  });

  it('is null for an ai_unavailable without a known reason', () => {
    expect(aiUnavailableReason(new NettError('ai_unavailable', 'x'))).toBeNull();
    expect(aiUnavailableReason(new NettError('ai_unavailable', 'x', { reason: 'later' }))).toBeNull();
    expect(aiUnavailableReason(new NettError('ai_unavailable', 'x', { reason: ['off'] }))).toBeNull();
  });
});
