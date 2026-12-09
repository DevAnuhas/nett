/**
 * The account choice for learning a layout or importing a file that names no account (docs/
 * learned-formats.md §8.1, D-131). The offer and learning themselves run in the one upload entry
 * (submit.ts).
 */
import 'server-only';
import { formats, withUser } from '@nett/server';
import type { StatementAccount } from '@nett/server/formats.ts';
import { getViewer } from '@/lib/data/viewer';
import { getReadSql, keepAlive, READ_ACQUIRE_TIMEOUT_MS } from '@/lib/server/db';

export type { DateOrder, LearnOffer, StatementAccount } from '@nett/server/formats.ts';

/** The person's bank and card accounts, for "which account is this statement for?" (read-only). */
export async function accountChoices(): Promise<StatementAccount[]> {
  const viewer = await getViewer();
  if (viewer.kind === 'fixture') return [];
  return keepAlive(
    withUser(getReadSql(), viewer.actor, async (ctx) => formats.statementAccounts(ctx), {
      readOnly: true,
      now: viewer.now,
      acquireTimeoutMs: READ_ACQUIRE_TIMEOUT_MS,
    }),
  );
}
