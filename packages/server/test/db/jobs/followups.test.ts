/**
 * The follow-up rules as one module for every kind (jobs/followups.ts runFollowups, D-165, D-180):
 * a kind with its own successes (as sign-in's `apple_token` revocations count `revoked` and
 * `already_gone`), the wait while the account still exists, and the give-up of a subject it cannot
 * read. Isolation: one rolled-back admin transaction on a 1990 clock (see news/jobs.test.ts).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql, TxSql } from '../../../src/db.ts';
import { runFollowups } from '../../../src/jobs/followups.ts';
import { inRollback } from '../billing/kit.ts';
import { createTestUser, deleteTestUsers, supabaseAdminSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';

const ERA = new Date('1990-06-01T00:00:00.000Z');
const HOUR = 3_600_000;

/** What the fake vendor answers for a subject: its label after the colon. */
async function answerFor(subject: string): Promise<'revoked' | 'already_gone'> {
  return subject.endsWith(':revoked') ? 'revoked' : 'already_gone';
}

/** `<owner id>:<label>`: the owner, and what the fake vendor answers for it. */
function ownerOf(subject: string): string | null {
  const [owner] = subject.split(':');
  return owner !== undefined && /^[0-9a-f-]{36}$/u.test(owner) ? owner : null;
}

describe('runFollowups', () => {
  const users: TestUser[] = [];
  let admin: Sql;

  beforeAll(() => {
    admin = supabaseAdminSql();
  });

  afterAll(async () => {
    await deleteTestUsers(...users);
    await admin.end({ timeout: 5 });
  });

  it('counts a kind’s own successes, waits while the account exists, and gives up a subject it cannot read', async () => {
    const [gone, alsoGone, staying] = await Promise.all([
      createTestUser('followups-gone'),
      createTestUser('followups-gone-2'),
      createTestUser('followups-stay'),
    ]);
    users.push(gone, alsoGone, staying);
    const acted: string[] = [];
    const outcome = await inRollback(
      async (tx: TxSql) => {
        await tx`delete from auth.users where id = any(${[gone.userId, alsoGone.userId]}::uuid[])`;
        const subjects = [
          `${gone.userId}:revoked`,
          `${alsoGone.userId}:already_gone`,
          `${staying.userId}:revoked`,
          'no owner here',
        ];
        for (const subject of subjects) {
          // oxlint-disable-next-line no-await-in-loop -- queued in order
          await tx`select nett.queue_deletion_followup('apple_token', ${subject}, ${ERA})`;
        }
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the job runs on the rolled-back transaction
        const sql = tx as unknown as Sql;
        const result = await runFollowups(
          {
            sql,
            now: new Date(ERA.getTime() + HOUR),
            hasTime: () => true,
            signal: new AbortController().signal,
          },
          {
            kind: 'apple_token',
            perRun: 10,
            outcomes: ['revoked', 'already_gone'] as const,
            ownerOf,
            act: async (subject) => {
              acted.push(subject);
              return answerFor(subject);
            },
            isStop: () => false,
            askedWaitMs: () => null,
            isRateLimited: () => false,
          },
        );
        const left = await tx<{ subject: string; given_up: boolean; last_error: string | null }[]>`
          select subject, given_up_at is not null as given_up, last_error from nett.deletion_followups
          where kind = 'apple_token' and created_at = ${ERA} order by subject`;
        return { counts: result.counts, left: [...left] };
      },
      { sql: admin },
    );
    expect({ ...outcome, acted: acted.toSorted() }).toStrictEqual({
      counts: { claimed: 4, revoked: 1, already_gone: 1, skipped: 1, failed: 0, given_up: 1 },
      left: [
        { subject: `${staying.userId}:revoked`, given_up: false, last_error: null },
        { subject: 'no owner here', given_up: true, last_error: 'malformed_subject' },
      ].toSorted((a, b) => a.subject.localeCompare(b.subject)),
      acted: [`${alsoGone.userId}:already_gone`, `${gone.userId}:revoked`].toSorted(),
    });
  });
});
