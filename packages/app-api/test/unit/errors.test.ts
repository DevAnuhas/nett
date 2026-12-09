/** The error envelope and the status of every code (docs/ios/ARCHITECTURE.md §4.1). */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { aiUnavailable, NettError } from '@nett/server/errors.ts';
import {
  API_ERROR_STATUS,
  AppApiError,
  INTERNAL_MESSAGE,
  errorResponse,
  issuesMessage,
  parseWith,
  toApiError,
} from '../../src/errors.ts';

/** A database error as postgres.js throws it. */
function pg(code: string): Error {
  return Object.assign(new Error('secret table detail'), { code });
}

/** The message toApiError gives for what `fn` throws. */
function thrownMessage(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    return `${toApiError(error).code}: ${toApiError(error).message}`;
  }
  return 'nothing thrown';
}

describe('the status of each code', () => {
  it('is exactly the contract', () => {
    expect(API_ERROR_STATUS).toStrictEqual({
      invalid_input: 400,
      unauthorized: 401,
      permission_denied: 403,
      not_found: 404,
      method_not_allowed: 405,
      conflict: 409,
      ai_unavailable: 409,
      payload_too_large: 413,
      unsupported: 422,
      rate_limited: 429,
      internal: 500,
      unavailable: 503,
    });
  });
});

describe('errorResponse', () => {
  it.each(['off', 'cap', 'outage', 'timeout'] as const)(
    'gives the client the exact AI reason %s',
    async (reason) => {
      const error = aiUnavailable(reason);
      const response = errorResponse(toApiError(error));
      expect(response.status).toBe(409);
      await expect(response.json()).resolves.toStrictEqual({
        error: { code: 'ai_unavailable', message: error.message, reason },
      });
    },
  );

  it('gives proposal conflicts their refusal and excludes other error details', async () => {
    const result = toApiError(
      new NettError('conflict', 'The proposal moved on.', {
        refusal: 'moved_on',
        text: 'synthetic explanation',
      }),
    );
    const response = errorResponse(result);
    await expect(response.json()).resolves.toStrictEqual({
      error: { code: 'conflict', message: 'The proposal moved on.', refusal: 'moved_on' },
    });
  });

  it('names a likely bank feed duplicate and its payments, and nothing else of the detail', async () => {
    const id = '0b6b1c2e-4f3a-4c5d-8e9f-a0b1c2d3e4f5';
    const result = toApiError(
      new NettError('conflict', 'This may already be in the bank feed: Rs 12.01 out on 3 Dec.', {
        refusal: 'bank_feed_duplicate',
        transactionIds: [id, 'not-an-id', 7],
        text: 'synthetic',
      }),
    );
    await expect(errorResponse(result).json()).resolves.toStrictEqual({
      error: {
        code: 'conflict',
        message: 'This may already be in the bank feed: Rs 12.01 out on 3 Dec.',
        refusal: 'bank_feed_duplicate',
        transactionIds: [id],
      },
    });
  });

  it('answers the envelope with its status, no-store and extra headers', async () => {
    const res = errorResponse({ code: 'rate_limited', message: 'Slow down.' }, { 'retry-after': '12' });
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('12');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('content-type')).toContain('application/json');
    await expect(res.json()).resolves.toStrictEqual({
      error: { code: 'rate_limited', message: 'Slow down.' },
    });
  });

  it('sends a refusal’s own Retry-After, and never its number in the body', async () => {
    const res = errorResponse(toApiError(new AppApiError('rate_limited', 'Later.', { retryAfter: 1800 })));
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('1800');
    await expect(res.json()).resolves.toStrictEqual({ error: { code: 'rate_limited', message: 'Later.' } });
  });
});

describe('toApiError', () => {
  it.each([
    ['not_found', 'not_found'],
    ['invalid_input', 'invalid_input'],
    ['permission_denied', 'permission_denied'],
    ['conflict', 'conflict'],
    ['unsupported', 'unsupported'],
    ['rate_limited', 'rate_limited'],
  ] as const)('passes NettError %s through with its message', (code, expected) => {
    expect(toApiError(new NettError(code, 'Plain words.'))).toStrictEqual({
      code: expected,
      message: 'Plain words.',
    });
  });

  it('sends the wait a use-case gives with its refusal (Start over’s limit, workspace.resetWorkspace)', async () => {
    const refusal = new NettError('rate_limited', 'Try again in 20 minutes.', {
      retryAfter: 1200,
      resets: 4,
    });
    expect(toApiError(refusal)).toStrictEqual({
      code: 'rate_limited',
      message: 'Try again in 20 minutes.',
      retryAfter: 1200,
    });
    const res = errorResponse(toApiError(refusal));
    expect([res.status, res.headers.get('retry-after')]).toStrictEqual([429, '1200']);
    // The body carries the words only, never the detail.
    await expect(res.json()).resolves.toStrictEqual({
      error: { code: 'rate_limited', message: 'Try again in 20 minutes.' },
    });
  });

  it.each([
    ['no detail', undefined],
    ['no wait', { resets: 4 }],
    ['a wait that is not a number', { retryAfter: '1200' }],
    ['a wait of zero', { retryAfter: 0 }],
    ['a negative wait', { retryAfter: -5 }],
    ['a fractional wait', { retryAfter: 1.5 }],
  ])('sends no Retry-After for a refusal with %s', (_, detail) => {
    expect(toApiError(new NettError('rate_limited', 'Later.', detail))).toStrictEqual({
      code: 'rate_limited',
      message: 'Later.',
    });
  });

  it('never tells the client a use-case is not implemented', () => {
    expect(toApiError(new NettError('not_implemented', 'getThing is not implemented yet'))).toStrictEqual({
      code: 'internal',
      message: INTERNAL_MESSAGE,
    });
  });

  it('passes the router’s own failures through', () => {
    expect(toApiError(new AppApiError('payload_too_large', 'Too big.'))).toStrictEqual({
      code: 'payload_too_large',
      message: 'Too big.',
    });
    expect(toApiError(new AppApiError('rate_limited', 'Later.', { retryAfter: 60 }))).toStrictEqual({
      code: 'rate_limited',
      message: 'Later.',
      retryAfter: 60,
    });
  });

  it('maps database refusals to plain words, never the database message', () => {
    expect(toApiError(pg('42501'))).toStrictEqual({
      code: 'permission_denied',
      message: 'This is not allowed for your account.',
    });
    expect(toApiError(pg('25006')).code).toBe('permission_denied');
    expect(toApiError(pg('23505')).code).toBe('conflict');
    expect(toApiError(pg('23514'))).toStrictEqual({
      code: 'invalid_input',
      message: 'Nett refused this change: it would break a ledger rule.',
    });
    expect(toApiError(pg('57014'))).toStrictEqual({ code: 'internal', message: INTERNAL_MESSAGE });
  });

  it('hides anything unknown behind a generic internal error', () => {
    for (const thrown of [new Error('connect ECONNREFUSED 10.0.0.1:5432'), 'boom', null, { code: 'nope' }]) {
      expect(toApiError(thrown)).toStrictEqual({ code: 'internal', message: INTERNAL_MESSAGE });
    }
  });
});

describe('parseWith', () => {
  const schema = z.strictObject({ name: z.string().min(1), amount: z.object({ minor: z.number().int() }) });

  it('returns the parsed value', () => {
    expect(parseWith(schema, { name: 'a', amount: { minor: 1 } })).toStrictEqual({
      name: 'a',
      amount: { minor: 1 },
    });
  });

  it('throws invalid_input naming each field', () => {
    expect(() => parseWith(schema, { name: '', amount: { minor: 1.5 } })).toThrow(AppApiError);
    const message = thrownMessage(() => parseWith(schema, { name: '', amount: { minor: 1.5 }, extra: true }));
    expect(message).toMatch(/^invalid_input: Invalid input\. /u);
    expect(message).toContain('name:');
    expect(message).toContain('amount.minor:');
  });

  it('says at most five problems and names the body itself for a root problem', () => {
    const many = thrownMessage(() => parseWith(z.array(z.number()), ['a', 'b', 'c', 'd', 'e', 'f', 'g']));
    expect(many.split(';')).toHaveLength(5);
    expect(thrownMessage(() => parseWith(z.object({}), 1))).toContain('body:');
    expect(issuesMessage([])).toBe('Invalid input. ');
  });
});
