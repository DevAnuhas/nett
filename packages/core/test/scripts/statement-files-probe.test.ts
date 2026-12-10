/**
 * The PDF function's key probe (scripts/statement-files-probe.ts): each answer has its meaning,
 * and the line it prints never carries anything but the status and the meaning. A request with no
 * answer prints only an error code, never the error's message, which can name the URL.
 */
import { describe, expect, it } from 'vitest';
import { failureLine, probeLine } from '../../../../scripts/lib/statement-files-probe.ts';

const URL_IN_MESSAGE = 'https://sampleref.supabase.test/functions/v1/statement-files';

describe('probeLine', () => {
  it.each([
    [415, /^415: accepted/u],
    [401, /^401: refused/u],
    [503, /^503: the PDF function holds no secret key/u],
    [500, /^500: an answer the probe doesn’t know/u],
  ])('says what %i means', (status, line) => {
    expect(probeLine(status)).toMatch(line);
  });
});

describe('failureLine', () => {
  /** An error whose message names the URL, as fetch's do, with these fields. */
  const failed = (fields: Record<string, unknown>): Error =>
    Object.assign(new Error(`fetch ${URL_IN_MESSAGE} failed`), fields);

  it.each<[string, unknown, string]>([
    [
      'a network error with its code (bun)',
      failed({ name: 'TypeError', code: 'ECONNREFUSED' }),
      'ECONNREFUSED',
    ],
    [
      'a network error with its cause’s code (Node)',
      failed({ name: 'TypeError', cause: { code: 'ENOTFOUND' } }),
      'ENOTFOUND',
    ],
    ['the timeout', failed({ name: 'TimeoutError' }), 'TimeoutError'],
    ['a code that is no code', failed({ name: 'TypeError', code: URL_IN_MESSAGE }), 'TypeError'],
    ['something thrown that is no error', URL_IN_MESSAGE, 'unknown'],
  ])('prints only the code of %s', (_, error, code) => {
    const line = failureLine(error);
    expect([line.startsWith(`no answer: ${code} `), line.includes('supabase')]).toStrictEqual([true, false]);
  });
});
