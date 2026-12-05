/**
 * POST /api/cron/storage-sweep (D-119): only with the cron secret; a dry run unless removing is
 * switched on, and a body can only ask for a dry run, never for removing; counts only in the answer.
 */
import { describe, expect, it } from 'vitest';
import { createStorageSweepHandler, isStorageSweepDeleting } from '../../../src/platform/routes.ts';
import type { StorageSweepResult } from '../../../src/platform/storage-sweep.ts';

const SECRET = 'cron-secret-for-tests-0123456789';
const NOW = new Date('2026-12-05T21:37:00.000Z');

const DONE: StorageSweepResult = {
  status: 'done',
  dryRun: true,
  goneOwners: { folders: 5, found: 2, owners: 1, objects: 3, young: 1, failed: 1, refused: false },
  startOver: { found: 1, owners: 1, objects: 2, referenced: 0, failed: 0 },
  capped: false,
  recorded: true,
};

function request(opts: { method?: string; secret?: string | null; body?: string } = {}): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const secret = opts.secret === undefined ? SECRET : opts.secret;
  if (secret !== null) headers.authorization = `Bearer ${secret}`;
  return new Request('https://nett.example.test/api/cron/storage-sweep', {
    method: opts.method ?? 'POST',
    headers,
    body: opts.method === 'GET' ? undefined : (opts.body ?? '{}'),
  });
}

/** A handler whose sweep records how it was asked to run and answers `answer`. */
function handler(opts: {
  deleting: boolean;
  cronSecret?: string;
  answer?: () => Promise<StorageSweepResult>;
}): {
  handle: (req: Request) => Promise<Response>;
  runs: { now: Date; dryRun: boolean }[];
  errors: unknown[];
} {
  const runs: { now: Date; dryRun: boolean }[] = [];
  const errors: unknown[] = [];
  const handle = createStorageSweepHandler({
    cronSecret: 'cronSecret' in opts ? opts.cronSecret : SECRET,
    deleting: opts.deleting,
    now: () => NOW,
    onError: (error) => {
      errors.push(error);
    },
    sweep: async (run) => {
      runs.push(run);
      return opts.answer === undefined ? DONE : opts.answer();
    },
  });
  return { handle, runs, errors };
}

/** The status and body the handler answers `req` with. */
async function answer(handle: (req: Request) => Promise<Response>, req: Request): Promise<[number, unknown]> {
  const res = await handle(req);
  return [res.status, await res.json()];
}

/** The status alone. */
async function status(handle: (req: Request) => Promise<Response>, req: Request): Promise<number> {
  const res = await handle(req);
  return res.status;
}

describe('the clean-up’s route', () => {
  it('refuses anything but POST, a missing secret, and a wrong one, without running', async () => {
    const { handle, runs } = handler({ deleting: true });
    const statuses = [
      await status(handle, request({ method: 'GET' })),
      await status(handle, request({ secret: null })),
      await status(handle, request({ secret: 'wrong-secret-for-tests-0123456789' })),
    ];
    expect([statuses, runs]).toStrictEqual([[405, 401, 401], []]);
  });

  it('answers not configured without a cron secret', async () => {
    const { handle, runs } = handler({ deleting: true, cronSecret: undefined });
    expect([await status(handle, request()), runs]).toStrictEqual([503, []]);
  });

  it('runs a dry run while removing is not switched on, whatever the body says', async () => {
    const { handle, runs } = handler({ deleting: false });
    await handle(request());
    await handle(request({ body: '{"dryRun":false}' }));
    expect(runs).toStrictEqual([
      { now: NOW, dryRun: true },
      { now: NOW, dryRun: true },
    ]);
  });

  it('removes once switched on, unless the body asks for a dry run', async () => {
    const { handle, runs } = handler({ deleting: true });
    await handle(request());
    await handle(request({ body: '' }));
    await handle(request({ body: '{"dryRun":true}' }));
    expect(runs.map((r) => r.dryRun)).toStrictEqual([false, false, true]);
  });

  it.each([
    ['not JSON', 'nope'],
    ['a dry-run flag that is not true or false', '{"dryRun":"yes"}'],
    ['an array', '[]'],
    ['anything else asked for', '{"dryRun":true,"owner":"6b1f0c2e-0000-4000-8000-000000000001"}'],
  ])('refuses a body that is %s, without running', async (_what, body) => {
    const { handle, runs } = handler({ deleting: true });
    expect([await status(handle, request({ body })), runs]).toStrictEqual([400, []]);
  });

  it('refuses a body over 1 KB', async () => {
    const { handle, runs } = handler({ deleting: true });
    const body = JSON.stringify({ dryRun: true, pad: 'x'.repeat(2000) });
    expect([await status(handle, request({ body })), runs]).toStrictEqual([413, []]);
  });

  it('answers the counts only', async () => {
    const { handle } = handler({ deleting: false });
    await expect(answer(handle, request())).resolves.toStrictEqual([
      200,
      {
        dryRun: true,
        goneOwners: { folders: 5, found: 2, owners: 1, objects: 3, young: 1, failed: 1, refused: false },
        startOver: { found: 1, owners: 1, objects: 2, referenced: 0, failed: 0 },
        capped: false,
        recorded: true,
      },
    ]);
  });

  it('answers 409 while another run holds the record', async () => {
    const { handle } = handler({ deleting: true, answer: async () => ({ status: 'already_running' }) });
    await expect(answer(handle, request())).resolves.toStrictEqual([409, { error: 'already_running' }]);
  });

  it('answers 503 and logs when the run could not start', async () => {
    const { handle, errors } = handler({
      deleting: true,
      answer: async () => {
        throw new Error('database beginRun failed');
      },
    });
    expect([await answer(handle, request()), errors.length]).toStrictEqual([
      [503, { error: 'unavailable' }],
      1,
    ]);
  });
});

describe('the delete switch (NETT_STORAGE_SWEEP)', () => {
  it.each([
    ['delete', true],
    ['Delete', false],
    ['DELETE', false],
    [' delete', false],
    ['delete ', false],
    ['true', false],
    ['1', false],
    ['on', false],
    ['', false],
    [undefined, false],
  ])('reads %j as removing: %s', (value, removing) => {
    expect(isStorageSweepDeleting(value)).toBe(removing);
  });
});
