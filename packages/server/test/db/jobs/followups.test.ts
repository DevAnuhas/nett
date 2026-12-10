/**
 * The follow-up rules as one module for every kind (jobs/followups.ts runFollowups, D-165, D-180):
 * a kind reads its own subjects into items (as sign-in's `apple_token` will), removed or already
 * gone are counted apart, the wait while the account still exists, the give-up of a subject it
 * cannot read, and of a failure the kind knows is permanent. Isolation: one rolled-back admin
 * transaction on a 1990 clock (see news/jobs.test.ts).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql, TxSql } from '../../../src/db.ts';
import { runFollowups } from '../../../src/jobs/followups.ts';
import type { FollowupDone } from '../../../src/jobs/followups.ts';
import { inRollback } from '../billing/kit.ts';
import { createTestUser, deleteTestUsers, supabaseAdminSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';

const ERA = new Date('1990-06-01T00:00:00.000Z');
const HOUR = 3_600_000;

/** A sample kind's item: what the fake vendor answers for it. */
interface Item {
  answer: 'done' | 'already_gone' | 'revoked_for_good';
}

class PermanentError extends Error {
  override name = 'PermanentError';
}

/** `<owner id>:<answer>`: the owner, and what the fake vendor answers for its item. */
function read(subject: string): { ownerId: string; item: Item } | null {
  const [ownerId, answer] = subject.split(':');
  if (ownerId === undefined || !/^[0-9a-f-]{36}$/u.test(ownerId)) return null;
  if (answer !== 'done' && answer !== 'already_gone' && answer !== 'revoked_for_good') return null;
  return { ownerId, item: { answer } };
}

async function act(item: Item): Promise<FollowupDone> {
  if (item.answer === 'revoked_for_good') throw new PermanentError('the vendor refuses this for good');
  return item.answer;
}

function permanentCode(error: unknown): string | null {
  return error instanceof PermanentError ? 'refused_for_good' : null;
}

/** Byte order, as Postgres's C collation sorts the subjects. */
function bySubject(a: { subject: string }, b: { subject: string }): number {
  if (a.subject === b.subject) return 0;
  return a.subject < b.subject ? -1 : 1;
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

  it('counts removed and already gone apart, waits while the account exists, gives up what can never be done', async () => {
    const [doneUser, goneUser, permanentUser, stayingUser] = await Promise.all([
      createTestUser('followups-done'),
      createTestUser('followups-gone'),
      createTestUser('followups-permanent'),
      createTestUser('followups-stay'),
    ]);
    users.push(doneUser, goneUser, permanentUser, stayingUser);
    const [done, gone, permanent, staying] = [doneUser, goneUser, permanentUser, stayingUser].map(
      (u) => u.userId,
    );
    const subjects = [
      `${String(done)}:done`,
      `${String(gone)}:already_gone`,
      `${String(permanent)}:revoked_for_good`,
      `${String(staying)}:done`,
      'no owner here',
    ];
    const outcome = await inRollback(
      async (tx: TxSql) => {
        await tx`delete from auth.users where id = any(${[doneUser.userId, goneUser.userId, permanentUser.userId]}::uuid[])`;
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
            read,
            act,
            isStop: () => false,
            askedWaitMs: () => null,
            isRateLimited: () => false,
            isPermanent: permanentCode,
          },
        );
        const left = await tx<{ subject: string; given_up: boolean; last_error: string | null }[]>`
          select subject, given_up_at is not null as given_up, last_error from nett.deletion_followups
          where kind = 'apple_token' and created_at = ${ERA} order by subject`;
        return { counts: result.counts, left: [...left] };
      },
      { sql: admin },
    );
    expect(outcome).toStrictEqual({
      counts: { claimed: 5, done: 1, already_gone: 1, skipped: 1, failed: 0, given_up: 2 },
      left: [
        { subject: `${String(permanent)}:revoked_for_good`, given_up: true, last_error: 'refused_for_good' },
        { subject: `${String(staying)}:done`, given_up: false, last_error: null },
        { subject: 'no owner here', given_up: true, last_error: 'unreadable_subject' },
      ].toSorted(bySubject),
    });
  });
});
