/**
 * Keys every owner's open "what was it?" questions into groups (questions.group_key, contracts-5
 * §A). Run once after the question-groups migration is deployed: SQL cannot reproduce the key (its
 * text normalisation lives in TypeScript), so questions raised before the migration have none.
 * Idempotent: a second run rekeys nothing. New questions are keyed as they are raised.
 *
 * Env: DATABASE_URL (nett_app, D-021, or a local postgres URL)
 * Usage: bun scripts/backfill-question-groups.ts
 * Prints counts only, never user data.
 */
import { audited, createDb, review, system } from '../packages/server/src/index.ts';
import type { Actor, Sql } from '../packages/server/src/index.ts';

function actor(userId: string): Actor {
  return { type: 'system', userId, id: 'backfill.question_groups', label: 'Question groups backfill' };
}

/**
 * Rekeys each owner in its own audited transaction (only `ownerIds` when given); returns how many
 * owners and questions it touched.
 */
export async function backfillQuestionGroups(
  sql: Sql,
  ownerIds?: readonly string[],
): Promise<{ owners: number; rekeyed: number; failed: number }> {
  const all = await system.listOwnersForJobs(sql);
  const only = ownerIds === undefined ? null : new Set(ownerIds);
  const owners = only === null ? all : all.filter((o) => only.has(o.userId));
  const total = { owners: owners.length, rekeyed: 0, failed: 0 };
  for (const owner of owners) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- one owner at a time keeps the load small
      const { rekeyed } = await audited<{ rekeyed: number }>(
        sql,
        actor(owner.userId),
        { action: 'system.backfill_question_groups', resultDetail: (r) => ({ rekeyed: r.rekeyed }) },
        async (ctx) => review.refreshQuestionGroups(ctx),
      );
      total.rekeyed += rekeyed;
    } catch {
      total.failed += 1;
    }
  }
  return total;
}

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (url === undefined || url.trim() === '') throw new Error('DATABASE_URL is required');
  const sql = createDb(url.trim(), { max: 2 });
  try {
    const summary = await backfillQuestionGroups(sql);
    process.stdout.write(`${JSON.stringify(summary)}\n`);
    if (summary.failed > 0) process.exitCode = 1;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

if (import.meta.main) {
  try {
    // oxlint-disable-next-line node/no-top-level-await -- a CLI entrypoint, never loaded with require()
    await main();
  } catch (error) {
    process.stderr.write(
      `backfill-question-groups: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}
