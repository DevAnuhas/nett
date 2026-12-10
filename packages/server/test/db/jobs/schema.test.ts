/**
 * The hourly jobs' database side (migration 20261210120000, D-180): the call pg_cron makes, the
 * per-job run record, and the deletion follow-up queue.
 *
 * Isolation: the queue is claimed by time, so every row here is queued in 1999 (2099 for the one
 * RevenueCat row), years no other file uses (the RevenueCat job's tests use 2001; real rows are
 * queued now), and each test removes its own rows. Job names carry a random suffix, so no other run of the "same" job interferes.
 */
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from 'vitest';
import type { Sql, TxSql } from '../../../src/db.ts';
import {
  beginJobRun,
  claimDeletionFollowups,
  deferDeletionFollowup,
  finishDeletionFollowup,
  finishJobRun,
  giveUpDeletionFollowup,
  queueDeletionFollowup,
} from '../../../src/system.ts';
import type { ClaimedFollowup, DeletionFollowupKind } from '../../../src/system.ts';
import { asUser, createTestUser, deleteTestUsers, supabaseAdminSql, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { codeOf, outcomes } from '../platform/outcomes.ts';
import { HOUR, MINUTE, inRollback } from '../billing/kit.ts';

const ERA = new Date('1999-03-01T00:00:00.000Z');

function at(ms: number): Date {
  return new Date(ERA.getTime() + ms);
}

function jobName(): string {
  return `test.run_${crypto.randomUUID().replaceAll('-', '').slice(0, 16)}`;
}

interface FollowupRow {
  attempts: number;
  next_attempt_at: Date;
  last_error: string | null;
  given_up_at: Date | null;
  created_at: Date;
}

async function callOutcome(name: string, path: string): Promise<string> {
  try {
    const [row] = await testSql()<{ id: number | null }[]>`select nett.call_function(${name}, ${path}) as id`;
    return row?.id === null ? 'null' : 'queued';
  } catch (error) {
    return codeOf(error);
  }
}

/** A run's id, or a failure: the test needs one to go on. */
async function startedRun(job: string, startedAt: Date): Promise<string> {
  const id = await beginJobRun(testSql(), job, startedAt);
  if (id === null) throw new Error(`no run of ${job}`);
  return id;
}

function firstId(rows: readonly { id: string }[]): string | null {
  return rows[0]?.id ?? null;
}

/** The subjects among `claimed` that are one of `mine`. */
function claimedOf(claimed: readonly ClaimedFollowup[], mine: readonly string[]): ClaimedFollowup[] {
  return claimed.filter((c) => mine.includes(c.subject));
}

/** Queues a follow-up in the era. */
async function queued(kind: DeletionFollowupKind, subject: string, when: Date): Promise<void> {
  await queueDeletionFollowup(testSql(), { kind, subject }, when);
}

describe('nett.call_function', () => {
  it('is a no-op without pg_net or secrets, and refuses anything but the jobs function', async () => {
    await expect(
      Promise.all([
        callOutcome('jobs', '/hourly'),
        callOutcome('jobs', '/anything'),
        callOutcome('billing', '/revenuecat'),
        callOutcome('app', '/hourly'),
      ]),
    ).resolves.toStrictEqual(['null', '22023', '22023', '22023']);
  });

  it('posts to the jobs function with its own secret once pg_net and the vault secrets exist', async () => {
    const requests = await inRollback(async (tx: TxSql) => {
      await tx`create extension if not exists pg_net`;
      await tx`select vault.create_secret('https://sample.supabase.test/functions/v1/', 'nett_functions_url')`;
      await tx`select vault.create_secret('jobs-secret-for-tests-0123456789abcdef', 'nett_jobs_secret')`;
      await tx`select nett.call_function('jobs', '/hourly')`;
      return [
        ...(await tx<{ url: string; auth: string | null; method: string }[]>`
          select url, method, headers->>'authorization' as auth from net.http_request_queue order by id`),
      ];
    });
    expect(requests).toStrictEqual([
      {
        url: 'https://sample.supabase.test/functions/v1/jobs/hourly',
        method: 'POST',
        auth: 'Bearer jobs-secret-for-tests-0123456789abcdef',
      },
    ]);
  });

  it('is not callable by the app role', async () => {
    const user = await createTestUser('call-fn');
    try {
      await expect(
        asUser(user, async ({ tx }) => tx`select nett.call_function('jobs', '/hourly')`)
          .then(() => 'ok')
          .catch(codeOf),
      ).resolves.toBe('42501');
    } finally {
      await deleteTestUsers(user);
    }
  });

  it('schedules the hourly jobs beside the others where pg_cron and pg_net exist', async () => {
    const [row] = await testSql()<{ src: string }[]>`
      select pg_get_functiondef('nett.schedule_jobs()'::regprocedure) as src`;
    expect(row?.src).toContain(`cron.schedule('nett-jobs-hourly', '17 * * * *'`);
    expect(row?.src).toContain(`nett.call_function('jobs', '/hourly')`);
    expect(row?.src).toContain(`cron.schedule('nett-storage-sweep', '37 21 * * *'`);
  });
});

describe('nett.job_runs', () => {
  it('records a run, refuses a second one while it is going, and allows one after 15 minutes', async () => {
    const job = jobName();
    const now = new Date();
    const first = await beginJobRun(testSql(), job, now);
    expect(first).not.toBeNull();
    await expect(beginJobRun(testSql(), job, new Date(now.getTime() + 15 * MINUTE - 1))).resolves.toBeNull();
    const second = await beginJobRun(testSql(), job, new Date(now.getTime() + 15 * MINUTE));
    expect(second).not.toBeNull();
    expect(second).not.toBe(first);
  });

  it('finishes a run once, with numeric counts and an error code', async () => {
    const job = jobName();
    const now = new Date();
    const id = await startedRun(job, now);
    await finishJobRun(testSql(), id, {
      finishedAt: new Date(now.getTime() + 1000),
      outcome: 'ok',
      counts: { read: 3, changed: 1 },
      error: null,
    });
    await expect(beginJobRun(testSql(), job, new Date(now.getTime() + 2000))).resolves.not.toBeNull();
    const again = await outcomes([
      finishJobRun(testSql(), id, { finishedAt: now, outcome: 'ok', counts: {}, error: null }),
    ]);
    expect(again).toStrictEqual(['55000']);
  });

  it('refuses counts that are not numbers, unknown outcomes and messages as errors', async () => {
    const id = await startedRun(jobName(), new Date());
    const refused = await outcomes([
      testSql()`select nett.finish_job_run(${id}, now(), 'ok', ${testSql().json({ who: 'someone' })}, null)`,
      testSql()`select nett.finish_job_run(${id}, now(), 'ok', '[]'::jsonb, null)`,
      testSql()`select nett.finish_job_run(${id}, now(), 'maybe', '{}'::jsonb, null)`,
      testSql()`select nett.finish_job_run(${id}, now(), 'error', '{}'::jsonb, 'a message with spaces')`,
      beginJobRun(testSql(), 'Not A Job Name', new Date()),
    ]);
    expect(refused).toStrictEqual(['22023', '22023', '23514', '23514', '23514']);
  });

  it('prunes runs older than 30 days when a run starts', async () => {
    // In a rolled-back transaction (the prune is relative to the start it is given), as the owner,
    // who alone reads the table directly.
    const owner = supabaseAdminSql();
    onTestFinished(async () => owner.end({ timeout: 5 }));
    const kept = await inRollback(
      async (tx) => {
        const job = jobName();
        const old = firstId(await tx<{ id: string }[]>`select nett.begin_job_run(${job}, ${at(0)}) as id`);
        await tx`select nett.begin_job_run(${jobName()}, ${at(30 * 24 * HOUR + 1)})`;
        const rows = await tx<
          { n: number }[]
        >`select count(*)::int as n from nett.job_runs where id = ${old}`;
        return rows[0]?.n;
      },
      { sql: owner },
    );
    expect(kept).toBe(0);
  });

  it('keeps the run record out of the app role', async () => {
    const user = await createTestUser('job-runs');
    try {
      const refused = await outcomes([
        asUser(user, async ({ tx }) => tx`select * from nett.job_runs`),
        asUser(user, async ({ tx }) => tx`select nett.begin_job_run('test.anything', now())`),
      ]);
      expect(refused).toStrictEqual(['42501', '42501']);
    } finally {
      await deleteTestUsers(user);
    }
  });
});

describe('nett.deletion_followups', () => {
  let admin: Sql;
  let users: TestUser[];

  beforeAll(() => {
    admin = supabaseAdminSql();
    users = [];
  });

  afterAll(async () => {
    await deleteTestUsers(...users);
    await admin.end({ timeout: 5 });
  });

  async function rowOf(kind: DeletionFollowupKind, subject: string): Promise<FollowupRow | null> {
    const [row] = await admin<FollowupRow[]>`
      select attempts, next_attempt_at, last_error, given_up_at, created_at
      from nett.deletion_followups where kind = ${kind} and subject = ${subject}`;
    return row ?? null;
  }

  async function cleanUp(kind: DeletionFollowupKind, subjects: string[]): Promise<void> {
    await admin`delete from nett.deletion_followups where kind = ${kind} and subject = any(${subjects})`;
  }

  it('claims a due row once (a 15-minute lease), and nothing that is not due', async () => {
    const [due, later] = [`contact-${crypto.randomUUID()}`, `contact-${crypto.randomUUID()}`];
    try {
      await queued('resend_contact', due, at(0));
      await queued('resend_contact', later, at(2 * HOUR));
      const claimed = await claimDeletionFollowups(testSql(), 'resend_contact', at(HOUR), 500);
      expect(claimedOf(claimed, [due, later])).toStrictEqual([
        { subject: due, createdAt: at(0), attempts: 0 },
      ]);
      await expect(rowOf('resend_contact', due)).resolves.toMatchObject({
        next_attempt_at: at(HOUR + 15 * MINUTE),
      });
      const again = await claimDeletionFollowups(testSql(), 'resend_contact', at(HOUR + MINUTE), 500);
      expect(claimedOf(again, [due])).toStrictEqual([]);
      const afterLease = await claimDeletionFollowups(
        testSql(),
        'resend_contact',
        at(HOUR + 15 * MINUTE),
        500,
      );
      expect(claimedOf(afterLease, [due])).toHaveLength(1);
    } finally {
      await cleanUp('resend_contact', [due, later]);
    }
  });

  it('counts a failed try with its error, and a skip without one', async () => {
    const subject = `contact-${crypto.randomUUID()}`;
    try {
      await queued('resend_contact', subject, at(0));
      await deferDeletionFollowup(testSql(), { kind: 'resend_contact', subject }, at(HOUR), 'http_503');
      await expect(rowOf('resend_contact', subject)).resolves.toMatchObject({
        attempts: 1,
        last_error: 'http_503',
        next_attempt_at: at(HOUR),
      });
      await deferDeletionFollowup(testSql(), { kind: 'resend_contact', subject }, at(2 * HOUR), null);
      await expect(rowOf('resend_contact', subject)).resolves.toMatchObject({
        attempts: 1,
        last_error: 'http_503',
        next_attempt_at: at(2 * HOUR),
      });
    } finally {
      await cleanUp('resend_contact', [subject]);
    }
  });

  it('never claims a given-up row, and starts it over when it is queued again', async () => {
    const subject = `contact-${crypto.randomUUID()}`;
    try {
      await queued('resend_contact', subject, at(0));
      await deferDeletionFollowup(testSql(), { kind: 'resend_contact', subject }, at(HOUR), 'timeout');
      await giveUpDeletionFollowup(testSql(), { kind: 'resend_contact', subject }, at(7 * 24 * HOUR), null);
      await expect(rowOf('resend_contact', subject)).resolves.toMatchObject({
        given_up_at: at(7 * 24 * HOUR),
        last_error: 'timeout',
      });
      const claimed = await claimDeletionFollowups(testSql(), 'resend_contact', at(30 * 24 * HOUR), 500);
      expect(claimedOf(claimed, [subject])).toStrictEqual([]);
      await queued('resend_contact', subject, at(40 * 24 * HOUR));
      await expect(rowOf('resend_contact', subject)).resolves.toStrictEqual({
        attempts: 0,
        next_attempt_at: at(40 * 24 * HOUR),
        last_error: null,
        given_up_at: null,
        created_at: at(40 * 24 * HOUR),
      });
    } finally {
      await cleanUp('resend_contact', [subject]);
    }
  });

  it('starts a waiting row over when it is queued again: its 7 days count from the new deletion', async () => {
    const subject = `contact-${crypto.randomUUID()}`;
    try {
      await queued('resend_contact', subject, at(0));
      await deferDeletionFollowup(testSql(), { kind: 'resend_contact', subject }, at(3 * HOUR), 'http_500');
      await queued('resend_contact', subject, at(6 * 24 * HOUR));
      await expect(rowOf('resend_contact', subject)).resolves.toStrictEqual({
        attempts: 0,
        next_attempt_at: at(6 * 24 * HOUR),
        last_error: null,
        given_up_at: null,
        created_at: at(6 * 24 * HOUR),
      });
    } finally {
      await cleanUp('resend_contact', [subject]);
    }
  });

  it('gives up or defers only the row a job claimed: one queued again meanwhile is left alone', async () => {
    const subject = `contact-${crypto.randomUUID()}`;
    try {
      await queued('resend_contact', subject, at(0));
      const [claimed] = claimedOf(await claimDeletionFollowups(testSql(), 'resend_contact', at(HOUR), 500), [
        subject,
      ]);
      // The person deleted again while the job held the old row.
      await queued('resend_contact', subject, at(2 * HOUR));
      const stale = { kind: 'resend_contact' as const, subject, createdAt: claimed?.createdAt };
      await giveUpDeletionFollowup(testSql(), stale, at(8 * 24 * HOUR), 'http_500');
      await deferDeletionFollowup(testSql(), stale, at(9 * 24 * HOUR), 'http_500');
      await expect(rowOf('resend_contact', subject)).resolves.toStrictEqual({
        attempts: 0,
        next_attempt_at: at(2 * HOUR),
        last_error: null,
        given_up_at: null,
        created_at: at(2 * HOUR),
      });
    } finally {
      await cleanUp('resend_contact', [subject]);
    }
  });

  it('gives up the claimed row when it is still the one queued', async () => {
    const subject = `contact-${crypto.randomUUID()}`;
    try {
      await queued('resend_contact', subject, at(0));
      const ref = { kind: 'resend_contact' as const, subject, createdAt: at(0) };
      await giveUpDeletionFollowup(testSql(), ref, at(7 * 24 * HOUR), 'timeout');
      await expect(rowOf('resend_contact', subject)).resolves.toMatchObject({
        given_up_at: at(7 * 24 * HOUR),
      });
    } finally {
      await cleanUp('resend_contact', [subject]);
    }
  });

  it('removes a finished row', async () => {
    const subject = `contact-${crypto.randomUUID()}`;
    // Queued in 2099: never due for the Apple job's tests (2002), which claim every due apple_token row.
    await queued('apple_token', subject, new Date('2099-01-01T00:00:00.000Z'));
    await finishDeletionFollowup(testSql(), 'apple_token', subject);
    await expect(rowOf('apple_token', subject)).resolves.toBeNull();
  });

  it('holds only a lowercase user id for RevenueCat, and only known kinds', async () => {
    const id = crypto.randomUUID();
    try {
      const refused = await outcomes([
        queueDeletionFollowup(testSql(), { kind: 'revenuecat_customer', subject: id.toUpperCase() }, at(0)),
        queueDeletionFollowup(testSql(), { kind: 'revenuecat_customer', subject: 'not-a-uuid' }, at(0)),
        testSql()`select nett.queue_deletion_followup('stripe_customer', ${id}, now())`,
        queueDeletionFollowup(testSql(), { kind: 'resend_contact', subject: '' }, at(0)),
        queueDeletionFollowup(testSql(), { kind: 'resend_contact', subject: 'bad\nsubject' }, at(0)),
        testSql()`select * from nett.claim_deletion_followups('resend_contact', now(), 0)`,
      ]);
      expect(refused).toStrictEqual(['23514', '23514', '23514', '23514', '23514', '22023']);
      // Queued in 2099: never due for the RevenueCat job's tests (2001) or anything real.
      await queueDeletionFollowup(
        testSql(),
        { kind: 'revenuecat_customer', subject: id },
        new Date('2099-01-01T00:00:00.000Z'),
      );
      await expect(rowOf('revenuecat_customer', id)).resolves.not.toBeNull();
    } finally {
      await cleanUp('revenuecat_customer', [id]);
    }
  });

  it('keeps the queue and its functions out of the app role, and open to the runtime role', async () => {
    const user = await createTestUser('followups');
    users.push(user);
    const refused = await outcomes([
      asUser(user, async ({ tx }) => tx`select * from nett.deletion_followups`),
      asUser(
        user,
        async ({ tx }) =>
          tx`select nett.queue_deletion_followup('revenuecat_customer', ${user.userId}, now())`,
      ),
      asUser(
        user,
        async ({ tx }) => tx`select * from nett.claim_deletion_followups('revenuecat_customer', now(), 1)`,
      ),
    ]);
    expect(refused).toStrictEqual(['42501', '42501', '42501']);
    const [row] = await testSql()<{ fns: boolean; table: boolean }[]>`
      select bool_and(has_function_privilege('nett_app', f, 'execute')) as fns,
             has_table_privilege('nett_app', 'nett.deletion_followups', 'select, insert, update, delete') as table
      from unnest(array[
        'nett.queue_deletion_followup(text, text, timestamptz)',
        'nett.claim_deletion_followups(text, timestamptz, integer)',
        'nett.finish_deletion_followup(text, text)',
        'nett.defer_deletion_followup(text, text, timestamptz, text, timestamptz)',
        'nett.give_up_deletion_followup(text, text, timestamptz, text, timestamptz)',
        'nett.begin_job_run(text, timestamptz)',
        'nett.finish_job_run(uuid, timestamptz, text, jsonb, text)'
      ]) f`;
    expect(row).toStrictEqual({ fns: true, table: false });
  });
});
