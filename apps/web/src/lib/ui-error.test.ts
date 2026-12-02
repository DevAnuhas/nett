import { describe, expect, it } from 'vitest';
import { NettError } from '@nett/server/errors.ts';
import { isUiError, toUiError } from './ui-error.ts';

describe('toUiError', () => {
  it('maps not_implemented to a calm, non-retryable state', () => {
    const e = toUiError(new NettError('not_implemented', 'getSafeToSpend is not implemented yet'));
    expect(e).toMatchObject({ code: 'not_implemented', retryable: false });
    expect(e.message).not.toContain('getSafeToSpend');
  });

  it.each([
    ['not_found', false],
    ['invalid_input', false],
    ['permission_denied', false],
    ['conflict', true],
    ['unsupported', false],
    ['rate_limited', true],
  ] as const)('maps %s', (code, retryable) => {
    const e = toUiError(new NettError(code, 'internal detail'));
    expect(e.code).toBe(code);
    expect(e.retryable).toBe(retryable);
    expect(e.title.length).toBeGreaterThan(0);
    expect(e.message).not.toContain('internal detail');
  });

  it('never leaks unknown errors', () => {
    const e = toUiError(new Error('connect ECONNREFUSED 10.0.0.1:6543 password=hunter2'));
    expect(e.code).toBe('unexpected');
    expect(JSON.stringify(e)).not.toContain('hunter2');
    expect(e.retryable).toBe(true);
  });

  it('handles thrown non-errors', () => {
    expect(toUiError('boom').code).toBe('unexpected');
    expect(toUiError(null).code).toBe('unexpected');
  });

  it('lets callers override copy per code', () => {
    const e = toUiError(new NettError('conflict', 'x'), {
      conflict: { title: 'Already answered', message: 'This question was answered somewhere else.' },
    });
    expect(e).toMatchObject({ code: 'conflict', title: 'Already answered' });
  });

  it('copy has no exclamation marks', () => {
    for (const code of ['not_found', 'conflict', 'rate_limited', 'not_implemented'] as const) {
      const e = toUiError(new NettError(code, ''));
      expect(`${e.title}${e.message}`).not.toContain('!');
    }
  });

  it('produces plain serialisable objects', () => {
    const e = toUiError(new NettError('not_found', 'x'));
    expect(structuredClone(e)).toStrictEqual(e);
    expect(isUiError(e)).toBe(true);
    expect(isUiError({ code: 'x' })).toBe(false);
  });
});
