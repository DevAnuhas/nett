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

function limited(retryAfter: unknown): NettError {
  return new NettError('rate_limited', 'You started over 3 times in the last hour.', {
    retryAfter,
    resets: 3,
  });
}

describe('startOverRefusal (the limit, in the app’s words)', () => {
  it.each([
    [1200, 'You can start over 3 times an hour. Try again in 20 minutes.'],
    [1199, 'You can start over 3 times an hour. Try again in 20 minutes.'],
    [61, 'You can start over 3 times an hour. Try again in 2 minutes.'],
    [60, 'You can start over 3 times an hour. Try again in 1 minute.'],
    [5, 'You can start over 3 times an hour. Try again in 1 minute.'],
    [3600, 'You can start over 3 times an hour. Try again in 60 minutes.'],
  ])('says a wait of %i seconds as %j', (retryAfter, message) => {
    expect(startOverRefusal(limited(retryAfter))).toStrictEqual({ title: 'Too many requests', message });
  });

  it('keeps the generic words for a limit without a wait it can read', () => {
    expect([startOverRefusal(limited(null)), startOverRefusal(limited('20 minutes'))]).toStrictEqual([
      undefined,
      undefined,
    ]);
  });

  it('leaves every other refusal to its own words', () => {
    expect(startOverRefusal(new NettError('permission_denied', 'Not in the demo'))).toBeUndefined();
  });
});
