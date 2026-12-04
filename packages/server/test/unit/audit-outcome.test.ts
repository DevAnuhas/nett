/**
 * What `audited` records as `denied` rather than `error` (review-32): a refusal the system chose,
 * no permission or over a limit, never a failure.
 */
import { describe, expect, it } from 'vitest';
import { isRefusal } from '../../src/db.ts';
import { NettError } from '../../src/errors.ts';

describe('isRefusal', () => {
  it('is a missing permission (RLS, a read-only actor, permission_denied) or a limit (rate_limited)', () => {
    expect([
      isRefusal(new NettError('permission_denied', 'Not yours')),
      isRefusal({ code: '42501' }),
      isRefusal({ code: '25006' }),
      isRefusal(new NettError('rate_limited', 'Too many')),
      isRefusal({ code: 'rate_limited' }),
    ]).toStrictEqual([true, true, true, true, true]);
  });

  it('is never a failure or bad input', () => {
    expect([
      isRefusal(new NettError('invalid_input', 'No')),
      isRefusal(new NettError('conflict', 'Already answered')),
      isRefusal(new Error('boom')),
      isRefusal({ code: '23505' }),
      isRefusal(null),
      isRefusal('rate_limited'),
    ]).toStrictEqual([false, false, false, false, false, false]);
  });
});
