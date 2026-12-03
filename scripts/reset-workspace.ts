/**
 * Resets one owner's workspace on a live database: their ledger is wiped, nett counts from
 * --track-from on, and (optionally) their SMS since --keep-sms-since are replayed after the wipe.
 * Dry run unless --apply. Prints counts only, never SMS text, names or numbers.
 *
 *   DATABASE_URL=… [SUPABASE_URL=… SUPABASE_SECRET_KEY=…] bun scripts/reset-workspace.ts \
 *     --owner <uuid> [--track-from 2026-11-01] [--keep-sms-since <iso> --restore-accounts] [--apply]
 *
 * Without SUPABASE_URL and SUPABASE_SECRET_KEY the stored statement files and receipt photos are
 * left alone (reported as null). The same reset is Settings › Start over in the app.
 */
import { parseArgs } from 'node:util';
import { createDb } from '../packages/server/src/db.ts';
import { runWorkspaceReset } from './lib/reset/run.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

function required(name: string, value: string | undefined): string {
  if (value === undefined || value.trim() === '') throw new Error(`${name} is required`);
  return value.trim();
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
  const since = values['keep-sms-since'];
  if (since !== undefined && Number.isNaN(Date.parse(since))) {
    throw new Error('--keep-sms-since must be an ISO instant');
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
        ...(values['track-from'] === undefined ? {} : { trackFrom: values['track-from'] }),
        ...(since === undefined ? {} : { keepSmsSince: new Date(since).toISOString() }),
      },
      storage,
    );
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    if ((report.notEmpty?.length ?? 0) > 0) process.exitCode = 1;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

if (import.meta.main) {
  try {
    // oxlint-disable-next-line node/no-top-level-await -- a CLI entrypoint, never loaded with require()
    await main();
  } catch (error) {
    process.stderr.write(`reset-workspace: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
