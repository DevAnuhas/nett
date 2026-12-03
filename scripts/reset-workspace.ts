/**
 * Resets one owner's workspace on a live database: their ledger is wiped, nett counts from
 * --track-from on, and (optionally) their SMS since --keep-sms-since are replayed after the wipe.
 * One transaction: a dry run (the default) rehearses all of it and rolls back; --apply commits,
 * unless the wipe left more than a new user has or a kept SMS would not come back, in which case it
 * rolls back too and says "refused". Prints counts only, never SMS text, names or numbers.
 *
 *   DATABASE_URL=… [SUPABASE_URL=… SUPABASE_SECRET_KEY=…] bun scripts/reset-workspace.ts \
 *     --owner <uuid> [--track-from 2026-11-01] [--keep-sms-since <iso instant with offset>
 *     --restore-accounts] [--apply]
 *
 * Exit code 1: refused, a rehearsal that --apply would refuse, an error (nothing changed), or stored
 * files left after a committed reset. Without SUPABASE_URL and SUPABASE_SECRET_KEY the stored
 * statement files and receipt photos are left alone (reported as null). The same reset is
 * Settings › Start over in the app.
 */
import { parseArgs } from 'node:util';
import { isIsoDate } from '../packages/core/src/ledger/dates.ts';
import { createDb } from '../packages/server/src/db.ts';
import { NettError } from '../packages/server/src/errors.ts';
import { INSTANT } from '../packages/server/src/platform/ingest-http.ts';
import { needsAttention, runWorkspaceReset } from './lib/reset/run.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

function required(name: string, value: string | undefined): string {
  if (value === undefined || value.trim() === '') throw new Error(`${name} is required`);
  return value.trim();
}

/**
 * What to print about a failure. A use-case's message can name an account or a card ending, and a
 * database error's can carry a value, so only their codes are printed. Our own messages are kept.
 */
export function failureLine(error: unknown): string {
  if (error instanceof NettError) return `refused by the use-case (${error.code}); nothing was changed`;
  const state = sqlState(error);
  if (state !== null) return `database error ${state}; check the state with a dry run before anything else`;
  return error instanceof Error ? error.message : 'unknown error';
}

/** A Postgres error's SQLSTATE (postgres.js names its errors PostgresError), or null. */
function sqlState(error: unknown): string | null {
  if (!(error instanceof Error) || error.name !== 'PostgresError') return null;
  const code: unknown = Reflect.get(error, 'code');
  return typeof code === 'string' ? code : null;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      owner: { type: 'string' },
      'track-from': { type: 'string' },
      'keep-sms-since': { type: 'string' },
      'restore-accounts': { type: 'boolean', default: false },
      apply: { type: 'boolean', default: false },
    },
  });
  const owner = required('--owner', values.owner);
  if (!UUID.test(owner)) throw new Error('--owner must be a user id (uuid)');
  const trackFrom = values['track-from'];
  if (trackFrom !== undefined && !isIsoDate(trackFrom)) throw new Error('--track-from must be YYYY-MM-DD');
  const since = values['keep-sms-since'];
  if (since !== undefined && !INSTANT.test(since)) {
    throw new Error(
      '--keep-sms-since must be an ISO instant with Z or an offset, e.g. 2026-12-01T09:30:00+05:30',
    );
  }
  const { env } = process;
  const storage =
    env.SUPABASE_URL === undefined || env.SUPABASE_SECRET_KEY === undefined
      ? null
      : { url: env.SUPABASE_URL, secretKey: env.SUPABASE_SECRET_KEY };
  const sql = createDb(required('DATABASE_URL', env.DATABASE_URL), { max: 2 });
  try {
    const report = await runWorkspaceReset(
      sql,
      {
        owner,
        apply: values.apply,
        restoreAccounts: values['restore-accounts'],
        ...(trackFrom === undefined ? {} : { trackFrom }),
        ...(since === undefined ? {} : { keepSmsSince: new Date(since).toISOString() }),
      },
      storage,
    );
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    if (needsAttention(report)) process.exitCode = 1;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

if (import.meta.main) {
  try {
    // oxlint-disable-next-line node/no-top-level-await -- a CLI entrypoint, never loaded with require()
    await main();
  } catch (error) {
    process.stderr.write(`reset-workspace: ${failureLine(error)}\n`);
    process.exitCode = 1;
  }
}
