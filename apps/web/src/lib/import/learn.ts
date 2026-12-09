/**
 * Learning a statement layout from the web (docs/learned-formats.md §8.1, D-131). Both steps are
 * no-ops while learning is off: the offer reads nothing, and the upload imports as it always has.
 */
import 'server-only';
import { formats, openAiPorts, withUser } from '@nett/server';
import type { ImportResult } from '@nett/server/contracts.ts';
import type { DateOrder, LearnOffer, StatementAccount } from '@nett/server/formats.ts';
import { serverEnv } from '@/env';
import type { ActionResult } from '@/lib/data/result';
import { getViewer } from '@/lib/data/viewer';
import { getReadSql, getSql, keepAlive, READ_ACQUIRE_TIMEOUT_MS } from '@/lib/server/db';
import { logServerError } from '@/lib/server/log';
import { toUiError, uiError } from '@/lib/ui-error';
import { checkStatementFile, mimeTypeFor } from './statement-file';

export type { DateOrder, LearnOffer, StatementAccount } from '@nett/server/formats.ts';

/**
 * The accounts to learn this file for, when learning is on, this person's AI may run, and nothing
 * reads the file yet. Null in every other case, including any failure: the upload then imports as
 * it always has, so an offer that cannot be made never blocks an import.
 */
export async function offerToLearn(file: File): Promise<LearnOffer | null> {
  if (!formats.formatLearningOn()) return null;
  const viewer = await getViewer();
  if (viewer.kind === 'fixture' || !checkStatementFile(file.name, file.size).ok) return null;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const ports = openAiPorts(serverEnv().OPENAI_API_KEY ?? null);
  try {
    return await keepAlive(
      withUser(
        getReadSql(),
        viewer.actor,
        async (ctx) => formats.learnOffer(ctx, ports, { fileName: file.name, bytes }),
        {
          readOnly: true,
          now: viewer.now,
          acquireTimeoutMs: READ_ACQUIRE_TIMEOUT_MS,
        },
      ),
    );
  } catch (error) {
    logServerError('formats.learn_offer', error);
    return null;
  }
}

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

/** Learns the file's layout for the account and imports it (or holds it with the mismatch). */
export async function runLearn(
  file: File,
  choice: { accountId: string; relearn: boolean; dateOrder?: DateOrder; cardOwed?: boolean },
): Promise<ActionResult<ImportResult>> {
  const viewer = await getViewer();
  if (viewer.kind === 'fixture') return { ok: false, error: uiError('ai_unavailable') };
  const check = checkStatementFile(file.name, file.size);
  if (!check.ok) return { ok: false, error: { ...uiError('unsupported'), message: check.message } };
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    const result = await keepAlive(
      formats.learnStatementFormat(
        getSql(),
        { actor: viewer.actor, audit: { action: 'web.learn_statement_format' } },
        openAiPorts(serverEnv().OPENAI_API_KEY ?? null),
        {
          input: {
            fileName: file.name,
            bytes,
            mimeType: mimeTypeFor(check.extension, file.type),
            accountId: choice.accountId,
            via: 'web',
            relearn: choice.relearn,
            ...(choice.dateOrder === undefined ? {} : { dateOrder: choice.dateOrder }),
            ...(choice.cardOwed === undefined ? {} : { cardOwed: choice.cardOwed }),
            now: viewer.now,
          },
        },
      ),
    );
    return { ok: true, data: result };
  } catch (error) {
    return {
      ok: false,
      error: toUiError(error, {
        ai_unavailable: {
          title: 'Nett couldn’t learn this layout now',
          message: 'Nothing was imported. Try again later, or add these payments by hand.',
        },
      }),
    };
  }
}
