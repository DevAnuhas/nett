import { describe, expect, it } from 'vitest';
import type { ActionResult } from '@/lib/data/result';
import { isStartOverConfirmation, startOver } from './start-over';

describe('isStartOverConfirmation (the same rule as the ConfirmSheet, matchesTypedPhrase)', () => {
  it.each(['start over', 'Start over', ' START OVER ', 'start  over', '\tstart\nover '])(
    'accepts %j',
    (typed) => {
      expect(isStartOverConfirmation(typed)).toBe(true);
    },
  );

  it.each(['', 'start', 'startover', 'start over now', 'yes', null, undefined, 42])('refuses %j', (typed) => {
    expect(isStartOverConfirmation(typed)).toBe(false);
  });
});

/** Runs Start over's server step with a recording reset; what ran, and what came back. */
const RESET: ActionResult<string> = { ok: true, data: 'reset' };

async function run(typed: unknown, resetResult: ActionResult<string> = RESET) {
  const ran: string[] = [];
  const result = await startOver(typed, {
    reset: async () => {
      ran.push('reset');
      return resetResult;
    },
    afterReset: async () => {
      ran.push('files');
    },
  });
  return { ok: result.ok, code: result.ok ? null : result.error.code, ran };
}

describe('startOver (the server action, before anything is wiped)', () => {
  it.each([['start'], [''], ['stop over'], [undefined], [null], [{ typed: 'start over' }]])(
    'refuses %j without running the reset',
    async (typed) => {
      await expect(run(typed)).resolves.toStrictEqual({ ok: false, code: 'invalid_input', ran: [] });
    },
  );

  it.each(['start over', 'Start over', 'START OVER', '  start over  '])(
    'runs the reset, then removes the files, for %j',
    async (typed) => {
      await expect(run(typed)).resolves.toStrictEqual({ ok: true, code: null, ran: ['reset', 'files'] });
    },
  );

  it('keeps the files when the reset was refused (nothing was wiped)', async () => {
    const refused: ActionResult<string> = {
      ok: false,
      error: {
        code: 'permission_denied',
        title: 'Not allowed',
        message: 'Not in the demo',
        retryable: false,
      },
    };
    await expect(run('start over', refused)).resolves.toStrictEqual({
      ok: false,
      code: 'permission_denied',
      ran: ['reset'],
    });
  });
});
