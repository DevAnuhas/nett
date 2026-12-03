/** The error envelope and the status of every code (docs/ios/ARCHITECTURE.md §4.1). */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { NettError } from '@nett/server/errors.ts';
import {
  API_ERROR_STATUS,
  AppApiError,
  INTERNAL_MESSAGE,
  errorResponse,
  issuesMessage,
  parseWith,
  toApiError,
} from '../../src/errors.ts';

describe('API_ERROR_STATUS', () => {
  it('is exactly the contract', () => {
    expect(API_ERROR_STATUS).toStrictEqual({
      invalid_input: 400,
      unauthorized: 401,
      permission_denied: 403,
      not_found: 404,
      method_not_allowed: 405,
      conflict: 409,
      payload_too_large: 413,
      unsupported: 422,
      rate_limited: 429,
      internal: 500,
    });
  });
});

describe('errorResponse', () => {
  it('answers the envelope with its status, no-store and extra headers', async () => {
    const res = errorResponse({ code: 'rate_limited', message: 'Slow down.' }, { 'retry-after': '12' });
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('12');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('content-type')).toContain('application/json');
    await expect(res.json()).resolves.toStrictEqual({ error: { code: 'rate_limited', message: 'Slow down.' } });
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
  });

  it('maps database refusals to plain words, never the database message', () => {
    const pg = (code: string) => Object.assign(new Error('secret table detail'), { code });
    expect(toApiError(pg('42501'))).toStrictEqual({
      code: 'permission_denied',
      message: 'This is not allowed for your account.',
    });
    expect(toApiError(pg('25006')).code).toBe('permission_denied');
    expect(toApiError(pg('23505')).code).toBe('conflict');
    expect(toApiError(pg('23514'))).toStrictEqual({
      code: 'invalid_input',
      message: 'nett refused this change: it would break a ledger rule.',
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
    try {
      parseWith(schema, { name: '', amount: { minor: 1.5 }, extra: true });
    } catch (error) {
      expect(toApiError(error).code).toBe('invalid_input');
      expect(toApiError(error).message).toMatch(/^Invalid input\. /u);
      expect(toApiError(error).message).toContain('name:');
      expect(toApiError(error).message).toContain('amount.minor:');
    }
  });

  it('says at most five problems and names the body itself for a root problem', () => {
    const issues = z.array(z.number()).safeParse(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
    expect(issues.success).toBe(false);
    const message = issuesMessage(issues.error?.issues ?? []);
    expect(message.split(';')).toHaveLength(5);
    expect(issuesMessage(z.object({}).safeParse(1).error?.issues ?? [])).toContain('body:');
  });
});
