import { describe, expect, it } from 'vitest';
import { NettError } from '@nett/server/errors.ts';
import type { ActionResult } from '@/lib/data/result';
import { startOver, startOverRefusal } from './start-over';

/** Runs Start over's server step with a recording reset; what ran, and what came back. */
const RESET: ActionResult<string> = { ok: true, data: 'reset' };
const DAY = '2026-11-01';

async function run(input: unknown, resetResult: ActionResult<string> = RESET) {
  const ran: string[] = [];
  const result = await startOver(input, {
    reset: async (trackFrom) => {
      ran.push(`reset from ${trackFrom}`);
      return resetResult;
    },
    afterReset: async () => {
      ran.push('files');
    },
  });
  return { ok: result.ok, code: result.ok ? null : result.error.code, ran };
}

const REFUSED = { ok: false, code: 'invalid_input', ran: [] };

describe('startOver (the server action, before anything is wiped)', () => {
  it.each([['start'], [''], ['stop over'], [undefined], [null], [42]])(
    'refuses the confirmation %j without running the reset',
    async (confirmation) => {
      await expect(run({ confirmation, trackFrom: DAY })).resolves.toStrictEqual(REFUSED);
    },
  );

  it.each([['2026-11-1'], ['1 Nov'], [''], [null], [undefined], ['2026-11-01T00:00']])(
    'refuses the first day %j without running the reset',
    async (trackFrom) => {
      await expect(run({ confirmation: 'start over', trackFrom })).resolves.toStrictEqual(REFUSED);
    },
  );

  it.each([
    ['start over'],
    [null],
    [{ typed: 'start over' }],
    [{ confirmation: 'start over', trackFrom: DAY, keep: 1 }],
  ])('refuses %j: only the confirmation and the first day', async (input) => {
    await expect(run(input)).resolves.toStrictEqual(REFUSED);
  });

  it('refuses a confirmation longer than any phrase', async () => {
    await expect(run({ confirmation: 'x'.repeat(101), trackFrom: DAY })).resolves.toStrictEqual(REFUSED);
  });

  it.each(['start over', 'Start over', 'START OVER', '  start over  '])(
    'resets from the day picked, then removes the files, for %j',
    async (confirmation) => {
      await expect(run({ confirmation, trackFrom: DAY })).resolves.toStrictEqual({
        ok: true,
        code: null,
        ran: [`reset from ${DAY}`, 'files'],
      });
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
    await expect(run({ confirmation: 'start over', trackFrom: DAY }, refused)).resolves.toStrictEqual({
      ok: false,
      code: 'permission_denied',
      ran: [`reset from ${DAY}`],
    });
  });
});

describe('startOverRefusal (the limit, in the server’s words, as the app shows them)', () => {
  it('says the limit with its wait', () => {
    const limited = new NettError(
      'rate_limited',
      'You started over 3 times in the last hour. Try again in 20 minutes.',
      { retryAfter: 1200, resets: 3 },
    );
    expect(startOverRefusal(limited)).toStrictEqual({
      title: 'Too many requests',
      message: 'You started over 3 times in the last hour. Try again in 20 minutes.',
    });
  });

  it('leaves every other refusal to the web’s copy for its code', () => {
    expect(startOverRefusal(new NettError('permission_denied', 'Not in the demo'))).toBeUndefined();
  });
});
