/** The refusals below are the real Supabase Auth (GoTrue v2.199.0) shapes: status, code, message. */
import { describe, expect, it } from 'vitest';
import {
  addressRetryAt,
  codeExpired,
  hourlyRetryAt,
  lastHourStart,
  requestsRetryAt,
  secondsUntil,
  sendFailureOf,
  verifyFailureOf,
} from './limits.ts';

const NOW = new Date('2026-12-03T10:00:00.000Z');
const at = (iso: string) => new Date(iso);

describe('sendFailureOf', () => {
  it.each([
    [
      'the same address too soon',
      {
        status: 429,
        code: 'over_email_send_rate_limit',
        message: 'For security purposes, you can only request this after 42 seconds.',
      },
      { kind: 'address', seconds: 42 },
    ],
    [
      'the same address with under a second left',
      {
        status: 429,
        code: 'over_email_send_rate_limit',
        message: 'For security purposes, you can only request this after 0 seconds.',
      },
      { kind: 'address', seconds: 1 },
    ],
    [
      'the project-wide hourly limit',
      { status: 429, code: 'over_email_send_rate_limit', message: 'email rate limit exceeded' },
      { kind: 'hourly' },
    ],
    [
      'an unknown wording of the email limit (the conservative reading)',
      { status: 429, code: 'over_email_send_rate_limit', message: 'Email limit reached' },
      { kind: 'hourly' },
    ],
    [
      'a 429 without a code that names seconds',
      { status: 429, message: 'For security purposes, you can only request this after 7 seconds.' },
      { kind: 'address', seconds: 7 },
    ],
    [
      'too many requests from this IP',
      { status: 429, code: 'over_request_rate_limit', message: 'Request rate limit reached' },
      { kind: 'requests' },
    ],
    [
      'an invalid address',
      { status: 400, code: 'email_address_invalid', message: 'x' },
      { kind: 'bad_email' },
    ],
    ['sign-ups closed', { status: 422, code: 'signup_disabled', message: 'x' }, { kind: 'not_allowed' }],
    ['anything else', { status: 500, code: 'unexpected_failure', message: 'x' }, { kind: 'other' }],
  ] as const)('%s', (_what, refusal, failure) => {
    expect(sendFailureOf(refusal)).toStrictEqual(failure);
  });
});

describe('verifyFailureOf', () => {
  it.each([
    [{ status: 403, code: 'otp_expired', message: 'Token has expired or is invalid' }, 'rejected'],
    [{ status: 429, code: 'over_request_rate_limit', message: 'Request rate limit reached' }, 'requests'],
    [{ status: 500, code: 'unexpected_failure', message: 'x' }, 'other'],
  ] as const)('%j -> %s', (refusal, kind) => {
    expect(verifyFailureOf(refusal).kind).toBe(kind);
  });
});

describe('retry times', () => {
  it('hourly: the oldest send in the last hour + 1 hour', () => {
    expect(hourlyRetryAt(at('2026-12-03T09:12:30.000Z'), NOW)).toStrictEqual({
      retryAt: at('2026-12-03T10:12:30.000Z'),
      known: true,
    });
  });

  it('hourly: within the hour (now + 1 hour) when Nett sent nothing in the last hour', () => {
    expect(hourlyRetryAt(null, NOW)).toStrictEqual({ retryAt: at('2026-12-03T11:00:00.000Z'), known: false });
  });

  it('hourly: never in the past', () => {
    expect(hourlyRetryAt(at('2026-12-03T08:00:00.000Z'), NOW).retryAt).toStrictEqual(NOW);
  });

  it('looks back exactly one hour for the oldest send', () => {
    expect(lastHourStart(NOW)).toStrictEqual(at('2026-12-03T09:00:00.000Z'));
  });

  it('per address: the seconds Supabase gave; per IP: one token of a 30-per-5-minutes bucket', () => {
    expect([addressRetryAt(NOW, 42), requestsRetryAt(NOW)]).toStrictEqual([
      at('2026-12-03T10:00:42.000Z'),
      at('2026-12-03T10:00:10.000Z'),
    ]);
  });

  it('counts whole seconds down to zero', () => {
    expect([
      secondsUntil(at('2026-12-03T10:00:41.200Z'), NOW),
      secondsUntil(NOW, NOW),
      secondsUntil(at('2026-12-03T09:59:00.000Z'), NOW),
    ]).toStrictEqual([42, 0, 0]);
  });

  it('a code lives 15 minutes', () => {
    expect([
      codeExpired(at('2026-12-03T09:45:00.000Z'), NOW),
      codeExpired(at('2026-12-03T09:44:59.000Z'), NOW),
    ]).toStrictEqual([false, true]);
  });
});
