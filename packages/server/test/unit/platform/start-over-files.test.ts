/**
 * After Start over committed, the owner's stored files go (removeStartOverFiles). A failure is never
 * the caller's answer (the reset has happened) but it can be traced on the web and in the app alike:
 * one log line naming Start over and the owner, never a path or a file's content, and one outcome
 * row for the activity log.
 */
import { describe, expect, it } from 'vitest';
import { removeStartOverFiles } from '../../../src/platform/start-over-files.ts';
import type { FilesStayed } from '../../../src/platform/start-over-files.ts';

const OWNER = '0b3f1c2e-00aa-4000-8000-000000000001';

/** Runs the clean-up with the given remover; what it reported and recorded. */
async function run(remove: ((userId: string) => Promise<number>) | null, record = recorder()) {
  const reported: unknown[] = [];
  const stayed = await removeStartOverFiles({
    ownerId: OWNER,
    remove,
    record: record.write,
    onError: (error) => {
      reported.push(error);
    },
  });
  return {
    stayed,
    logged: reported.map((e) => (e instanceof Error ? e.message : String(e))),
    recorded: record.rows,
  };
}

function recorder(fail = false): {
  rows: FilesStayed[];
  write: (d: { error: FilesStayed }) => Promise<void>;
} {
  const rows: FilesStayed[] = [];
  return {
    rows,
    write: async ({ error }) => {
      if (fail) throw new Error('audit write failed');
      rows.push(error);
    },
  };
}

describe('removeStartOverFiles', () => {
  it('removes the owner’s files and records nothing when that worked', async () => {
    const asked: string[] = [];
    const result = await run(async (userId) => {
      asked.push(userId);
      return 3;
    });
    expect({ ...result, asked }).toStrictEqual({ stayed: null, logged: [], recorded: [], asked: [OWNER] });
  });

  it('says the files stayed when Storage fails, and why, without the failure’s detail in the record', async () => {
    const result = await run(async () => {
      throw new Error('storage delete failed: 503');
    });
    expect(result).toStrictEqual({
      stayed: 'storage_failed',
      logged: [`start over: the stored files of ${OWNER} stayed (storage delete failed: 503)`],
      recorded: ['storage_failed'],
    });
  });

  it('says the files stayed when there is no Storage key to remove them with', async () => {
    await expect(run(null)).resolves.toStrictEqual({
      stayed: 'no_storage_key',
      logged: [`start over: the stored files of ${OWNER} stayed (no Storage key)`],
      recorded: ['no_storage_key'],
    });
  });

  it('names an unknown cause for a failure that is not an Error', async () => {
    const result = await run(async () => {
      // oxlint-disable-next-line no-throw-literal, typescript/only-throw-error -- what a careless library may throw
      throw 'nope';
    });
    expect(result.logged).toStrictEqual([`start over: the stored files of ${OWNER} stayed (unknown cause)`]);
  });

  it('still logs, and does not throw, when the outcome row cannot be written', async () => {
    const result = await run(async () => {
      throw new Error('storage delete failed: 503');
    }, recorder(true));
    expect(result).toStrictEqual({
      stayed: 'storage_failed',
      logged: [
        `start over: the stored files of ${OWNER} stayed (storage delete failed: 503)`,
        'audit write failed',
      ],
      recorded: [],
    });
  });
});
