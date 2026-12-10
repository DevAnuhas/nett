/**
 * News's hourly jobs (news/jobs.ts, D-180): syncing contacts to Resend, the welcome email inside the
 * day's cap, deleting the contacts deleted accounts left (only once the account is gone), pruning.
 *
 * Isolation: claims are global by time, so every scenario runs inside one transaction on the admin
 * connection that is rolled back at its end (billing/kit.ts inRollback), on a clock in 1990: its
 * rows are never visible to another file, and its claims see only rows due by 1990, which no other
 * file makes. The transaction is the jobs' pool. Users are created (committed) outside it and
 * deleted after.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql, TxSql } from '../../../src/db.ts';
import { ResendError } from '../../../src/news/resend.ts';
import type { ResendPort } from '../../../src/news/resend.ts';
import { readUnsubscribeToken } from '../../../src/news/tokens.ts';
import { fakeResend, resendOutage, resendRefusal } from '../../support/resend-fake.ts';
import type { FakeResend } from '../../support/resend-fake.ts';
import { inRollback } from '../billing/kit.ts';
import { deleteTestUsers, supabaseAdminSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { ERA, at, followupsOf, jobDeps, oneClickToken, runJob, stateOf, subscriber } from './jobs-kit.ts';
import { DAY, HOUR, TOKEN_SECRET, confirmedUser, hex64 } from './kit.ts';

describe('news jobs', () => {
  const users: TestUser[] = [];
  let admin: Sql;

  beforeAll(() => {
    admin = supabaseAdminSql();
  });

  afterAll(async () => {
    await deleteTestUsers(...users);
    await admin.end({ timeout: 5 });
  });

  async function person(label: string): Promise<TestUser> {
    const user = await confirmedUser(label);
    users.push(user);
    return user;
  }

  async function rolledBack<T>(fn: (tx: TxSql) => Promise<T>): Promise<T> {
    return inRollback(fn, { sql: admin });
  }

  describe('news.sync_contacts', () => {
    it('creates contacts with the account’s banks and setup steps, and a footer address’s, then drops the address', async () => {
      const user = await person('news-job-sync');
      const resend = fakeResend();
      const footerEmail = `news-job-footer-${crypto.randomUUID().slice(0, 8)}@nett.test`;
      const outcome = await rolledBack(async (tx) => {
        await tx`
          insert into nett.accounts (owner_id, kind, name, currency, bank_code)
          values (${user.userId}, 'bank', 'Sample current', 'LKR', 'sampath'),
                 (${user.userId}, 'wallet', 'Sample wallet', 'LKR', 'genie'),
                 (${user.userId}, 'bank', 'Old account', 'LKR', 'boc')`;
        await tx`update nett.accounts set archived_at = ${ERA} where owner_id = ${user.userId} and bank_code = 'boc'`;
        await tx`update nett.profiles set onboarding = onboarding || '{"picture_saved_at": "1990-03-01"}'::jsonb
          where owner_id = ${user.userId}`;
        await tx`insert into nett.push_subscriptions (owner_id, endpoint, p256dh, auth)
          values (${user.userId}, 'https://push.sample.test/endpoint', 'p256dh-sample', 'auth-sample')`;
        const account = await subscriber(tx, { ownerId: user.userId });
        const footer = await subscriber(tx, { email: footerEmail });
        const result = await runJob(tx, jobDeps(resend), 'news.sync_contacts', at(HOUR));
        return { result, account: await stateOf(tx, account), footer: await stateOf(tx, footer) };
      });
      expect({
        counts: outcome.result.counts,
        account: [outcome.account?.synced, outcome.account?.resend_contact_id],
        footer: [outcome.footer?.synced, outcome.footer?.email, outcome.footer?.resend_contact_id],
        contacts: [resend.contactFor(user.email), resend.contactFor(footerEmail)].map((c) => [
          c?.unsubscribed,
          c?.properties,
        ]),
      }).toStrictEqual({
        counts: { properties: 0, claimed: 2, synced: 2, stale: 0, gone: 0, failed: 0 },
        account: [true, resend.contactFor(user.email)?.id],
        footer: [true, null, resend.contactFor(footerEmail)?.id],
        contacts: [
          [false, { banks: 'genie,sampath', setup: 'picture,notifications' }],
          [false, { banks: '', setup: '' }],
        ],
      });
    });

    it('unsubscribes a withdrawn subscriber’s contact, keeping it; needs nothing for one without', async () => {
      const user = await person('news-job-unsub');
      const resend = fakeResend();
      const { id } = await resend.upsertContact({
        email: user.email,
        unsubscribed: false,
        properties: { banks: '', setup: '' },
      });
      const outcome = await rolledBack(async (tx) => {
        const withContact = await subscriber(tx, {
          ownerId: user.userId,
          state: 'withdrawn',
          contactId: id,
          contactEmail: user.email,
        });
        const without = await subscriber(tx, {
          email: `news-job-none-${hex64().slice(0, 8)}@nett.test`,
          state: 'withdrawn',
        });
        const result = await runJob(tx, jobDeps(resend), 'news.sync_contacts', at(HOUR));
        return { result, rows: [await stateOf(tx, withContact), await stateOf(tx, without)] };
      });
      expect({
        counts: outcome.result.counts,
        rows: outcome.rows.map((r) => [r?.synced, r?.resend_contact_id]),
        contact: resend.contacts.get(id)?.unsubscribed,
        calls: resend.calls.slice(1),
      }).toStrictEqual({
        counts: { properties: 0, claimed: 2, synced: 2, stale: 0, gone: 0, failed: 0 },
        rows: [
          [true, id],
          [true, null],
        ],
        contact: true,
        calls: [`update ${id}`],
      });
    });

    it('replaces the contact when the account’s address changed, deleting the old one', async () => {
      const user = await person('news-job-replace');
      const resend = fakeResend();
      const old = await resend.upsertContact({
        email: 'old-address@nett.test',
        unsubscribed: false,
        properties: { banks: '', setup: '' },
      });
      const outcome = await rolledBack(async (tx) => {
        const id = await subscriber(tx, {
          ownerId: user.userId,
          contactId: old.id,
          contactEmail: 'old-address@nett.test',
        });
        await runJob(tx, jobDeps(resend), 'news.sync_contacts', at(HOUR));
        return stateOf(tx, id);
      });
      const fresh = resend.contactFor(user.email);
      expect({
        contact: outcome?.resend_contact_id,
        old: resend.contacts.has(old.id),
        fresh: fresh?.unsubscribed,
      }).toStrictEqual({ contact: fresh?.id, old: false, fresh: false });
    });

    it('backs off after Resend fails, recording a code and never an address', async () => {
      const user = await person('news-job-fail');
      const resend = fakeResend();
      resend.failNext('upsert', resendRefusal('validation_error'));
      const outcome = await rolledBack(async (tx) => {
        const id = await subscriber(tx, { ownerId: user.userId });
        const result = await runJob(tx, jobDeps(resend), 'news.sync_contacts', at(HOUR));
        return { result, row: await stateOf(tx, id) };
      });
      expect({
        counts: outcome.result.counts,
        row: [
          outcome.row?.synced,
          outcome.row?.sync_attempts,
          outcome.row?.sync_error,
          outcome.row?.next_sync_at,
        ],
      }).toStrictEqual({
        counts: { properties: 0, claimed: 1, synced: 0, stale: 0, gone: 0, failed: 1 },
        row: [false, 1, 'validation_error', at(2 * HOUR)],
      });
    });

    it('queues the contact it made for deletion when the account went while it ran', async () => {
      const user = await person('news-job-gone');
      const resend = fakeResend();
      const outcome = await rolledBack(async (tx) => {
        await subscriber(tx, { ownerId: user.userId });
        const racing: ResendPort = {
          ...resend,
          upsertContact: async (fields, opts) => {
            const made = await resend.upsertContact(fields, opts);
            await tx`delete from auth.users where id = ${user.userId}`;
            return made;
          },
        };
        const result = await runJob(tx, jobDeps(racing), 'news.sync_contacts', at(HOUR));
        return { result, followups: await followupsOf(tx, user.userId) };
      });
      expect(outcome).toStrictEqual({
        result: { counts: { properties: 0, claimed: 1, synced: 0, stale: 0, gone: 1, failed: 0 } },
        followups: [
          {
            subject: `${user.userId}:${String(resend.contactFor(user.email)?.id)}`,
            attempts: 0,
            given_up: false,
          },
        ],
      });
    });

    it('stops without a failure when its budget runs out mid-call', async () => {
      const user = await person('news-job-stop');
      const resend = fakeResend();
      resend.failNext('upsert', new ResendError('aborted'));
      const outcome = await rolledBack(async (tx) => {
        const id = await subscriber(tx, { ownerId: user.userId });
        const result = await runJob(tx, jobDeps(resend), 'news.sync_contacts', at(HOUR));
        return { result, row: await stateOf(tx, id) };
      });
      expect({
        counts: outcome.result.counts,
        row: [outcome.row?.synced, outcome.row?.sync_attempts, outcome.row?.next_sync_at],
      }).toStrictEqual({
        counts: { properties: 0, claimed: 1, synced: 0, stale: 0, gone: 0, failed: 0 },
        row: [false, 0, new Date(at(HOUR).getTime() + 15 * 60_000)],
      });
    });
  });

  describe('news.welcome', () => {
    it('sends what the day’s cap allows with a one-click unsubscribe; the rest wait for the next UTC day', async () => {
      const [first, second] = await Promise.all([person('news-welcome-a'), person('news-welcome-b')]);
      const resend = fakeResend();
      const outcome = await rolledBack(async (tx) => {
        const a = await subscriber(tx, { ownerId: first.userId, welcomeDue: ERA });
        const b = await subscriber(tx, { ownerId: second.userId, welcomeDue: at(1000) });
        const result = await runJob(tx, jobDeps(resend, 1), 'news.welcome', at(HOUR));
        return { result, a: await stateOf(tx, a), b: await stateOf(tx, b), ids: [a, b] };
      });
      const [sent] = resend.sent;
      const oneClick = oneClickToken(sent?.headers);
      expect({
        counts: outcome.result.counts,
        to: resend.sent.map((e) => e.to),
        a: [outcome.a?.welcome_sent_at, outcome.a?.welcome_due_at],
        b: [outcome.b?.welcome_sent_at, outcome.b?.welcome_due_at, outcome.b?.welcome_attempts],
        unsubscribes: await readUnsubscribeToken(TOKEN_SECRET, oneClick),
      }).toStrictEqual({
        counts: { claimed: 2, sent: 1, cancelled: 0, failed: 0, given_up: 0, waiting: 1 },
        to: [first.email],
        a: [at(HOUR), null],
        b: [null, new Date('1990-03-02T00:00:00.000Z'), 0],
        unsubscribes: outcome.ids[0],
      });
    });

    it('gives a refused send back to the day and tries again later; gives up after 7 days', async () => {
      const [fresh, stale] = await Promise.all([person('news-welcome-retry'), person('news-welcome-stale')]);
      const resend = fakeResend();
      resend.failNext('send', resendRefusal());
      resend.failNext('send', resendOutage());
      const outcome = await rolledBack(async (tx) => {
        const retry = await subscriber(tx, { ownerId: fresh.userId, welcomeDue: at(8 * DAY) });
        const old = await subscriber(tx, { ownerId: stale.userId, welcomeDue: ERA });
        const result = await runJob(tx, jobDeps(resend), 'news.welcome', at(8 * DAY + HOUR));
        const [sentToday] = await tx<{ n: number }[]>`select nett.news_sent_on(${at(8 * DAY)}) as n`;
        return {
          result,
          retry: await stateOf(tx, retry),
          old: await stateOf(tx, old),
          sentToday: sentToday?.n,
        };
      });
      expect({
        counts: outcome.result.counts,
        old: [outcome.old?.welcome_sent_at, outcome.old?.welcome_due_at],
        retry: [outcome.retry?.welcome_attempts, outcome.retry?.welcome_due_at],
        sentToday: outcome.sentToday,
      }).toStrictEqual({
        counts: { claimed: 2, sent: 0, cancelled: 0, failed: 1, given_up: 1, waiting: 0 },
        old: [null, null],
        // The oldest is claimed first: Resend refuses it and it is past 7 days, so it is given up and
        // its send given back; the other's answer is lost, so its send stays counted and it waits an hour.
        retry: [1, at(8 * DAY + 2 * HOUR)],
        sentToday: 1,
      });
    });

    it('gives a welcome up 7 days after it was first due, however often its retries moved it', async () => {
      const user = await person('news-welcome-giveup');
      const resend = fakeResend();
      const outcome = await rolledBack(async (tx) => {
        const id = await subscriber(tx, { ownerId: user.userId, welcomeDue: ERA });
        const runs: string[] = [];
        for (let day = 0; day <= 8; day += 1) {
          resend.failNext('send', resendRefusal());
          // oxlint-disable-next-line no-await-in-loop -- one run a day, in order
          const { counts } = await runJob(tx, jobDeps(resend), 'news.welcome', at(day * DAY + HOUR));
          runs.push(`${String(counts.failed)}/${String(counts.given_up)}`);
        }
        return { runs, row: await stateOf(tx, id) };
      });
      expect({
        runs: outcome.runs,
        row: [outcome.row?.welcome_due_at, outcome.row?.welcome_sent_at],
        sent: resend.sent,
      }).toStrictEqual({
        // Failing daily; the run 7 days after it was first due gives it up, and nothing is due after.
        runs: ['1/0', '1/0', '1/0', '1/0', '1/0', '1/0', '1/0', '0/1', '0/0'],
        row: [null, null],
        sent: [],
      });
    });

    it('welcomes a footer subscriber with the footer’s words, then lets the address go', async () => {
      const resend = fakeResend();
      const email = `news-welcome-footer-${hex64().slice(0, 8)}@nett.test`;
      const contact = await resend.upsertContact({
        email,
        unsubscribed: false,
        properties: { banks: '', setup: '' },
      });
      const outcome = await rolledBack(async (tx) => {
        const id = await subscriber(tx, {
          email,
          contactId: contact.id,
          contactEmail: email,
          welcomeDue: ERA,
        });
        const result = await runJob(tx, jobDeps(resend), 'news.welcome', at(HOUR));
        return { counts: result.counts, row: await stateOf(tx, id) };
      });
      const [sent] = resend.sent;
      expect({
        counts: outcome.counts,
        to: sent?.to,
        words: sent?.text.includes('on nettsavings.com'),
        row: [outcome.row?.welcome_sent_at, outcome.row?.email],
      }).toStrictEqual({
        counts: { claimed: 1, sent: 1, cancelled: 0, failed: 0, given_up: 0, waiting: 0 },
        to: email,
        words: true,
        row: [at(HOUR), null],
      });
    });

    it('never welcomes someone who withdrew before it went', async () => {
      const user = await person('news-welcome-withdrawn');
      const resend = fakeResend();
      const result = await rolledBack(async (tx) => {
        await subscriber(tx, { ownerId: user.userId, state: 'withdrawn', welcomeDue: ERA });
        return runJob(tx, jobDeps(resend), 'news.welcome', at(HOUR));
      });
      expect({ counts: result.counts, sent: resend.sent }).toStrictEqual({
        counts: { claimed: 0, sent: 0, cancelled: 0, failed: 0, given_up: 0, waiting: 0 },
        sent: [],
      });
    });
  });

  describe('news.resend_deletions', () => {
    it('waits while the account exists, deletes the contact once it is gone, and gives up an unreadable row', async () => {
      const [staying, leaving] = await Promise.all([person('news-del-stay'), person('news-del-leave')]);
      const resend = fakeResend();
      const kept = await resend.upsertContact({
        email: staying.email,
        unsubscribed: true,
        properties: { banks: '', setup: '' },
      });
      const gone = await resend.upsertContact({
        email: leaving.email,
        unsubscribed: true,
        properties: { banks: '', setup: '' },
      });
      const unreadable = `not-an-owner:${hex64().slice(0, 12)}`;
      const outcome = await rolledBack(async (tx) => {
        await tx`delete from auth.users where id = ${leaving.userId}`;
        for (const subject of [`${staying.userId}:${kept.id}`, `${leaving.userId}:${gone.id}`, unreadable]) {
          // oxlint-disable-next-line no-await-in-loop -- three rows, queued in order
          await tx`select nett.queue_deletion_followup('resend_contact', ${subject}, ${ERA})`;
        }
        const result = await runJob(tx, jobDeps(resend), 'news.resend_deletions', at(HOUR));
        const [odd] = await tx<{ given_up: boolean; last_error: string | null }[]>`
          select given_up_at is not null as given_up, last_error from nett.deletion_followups
          where kind = 'resend_contact' and subject = ${unreadable}`;
        return {
          result,
          staying: await followupsOf(tx, staying.userId),
          leaving: await followupsOf(tx, leaving.userId),
          odd,
        };
      });
      expect({
        counts: outcome.result.counts,
        staying: outcome.staying,
        leaving: outcome.leaving,
        odd: outcome.odd,
        contacts: [resend.contacts.has(kept.id), resend.contacts.has(gone.id)],
      }).toStrictEqual({
        counts: { claimed: 3, done: 1, skipped: 1, failed: 0, given_up: 1 },
        staying: [{ subject: `${staying.userId}:${kept.id}`, attempts: 0, given_up: false }],
        leaving: [],
        odd: { given_up: true, last_error: 'malformed_subject' },
        contacts: [true, false],
      });
    });

    it('retries a 404 that is not Resend saying not_found, never counting it done', async () => {
      const user = await person('news-del-404');
      const resend = fakeResend();
      resend.failNext('delete', new ResendError('http', { status: 404, resendName: null }));
      const outcome = await rolledBack(async (tx) => {
        await tx`delete from auth.users where id = ${user.userId}`;
        await tx`select nett.queue_deletion_followup('resend_contact', ${`${user.userId}:contact-c`}, ${ERA})`;
        const result = await runJob(tx, jobDeps(resend), 'news.resend_deletions', at(HOUR));
        return { counts: result.counts, left: await followupsOf(tx, user.userId) };
      });
      expect(outcome).toStrictEqual({
        counts: { claimed: 1, done: 0, skipped: 0, failed: 1, given_up: 0 },
        left: [{ subject: `${user.userId}:contact-c`, attempts: 1, given_up: false }],
      });
    });

    it('retries after Resend fails, and counts a contact Resend no longer has as done', async () => {
      const [failing, missing] = await Promise.all([person('news-del-fail'), person('news-del-missing')]);
      const resend = fakeResend();
      resend.failNext('delete', resendOutage());
      const outcome = await rolledBack(async (tx) => {
        await tx`delete from auth.users where id = any(${[failing.userId, missing.userId]}::uuid[])`;
        await tx`select nett.queue_deletion_followup('resend_contact', ${`${failing.userId}:contact-a`}, ${ERA})`;
        await tx`select nett.queue_deletion_followup('resend_contact', ${`${missing.userId}:contact-b`}, ${at(1000)})`;
        const result = await runJob(tx, jobDeps(resend), 'news.resend_deletions', at(HOUR));
        return {
          result,
          failing: await followupsOf(tx, failing.userId),
          missing: await followupsOf(tx, missing.userId),
        };
      });
      expect(outcome).toStrictEqual({
        result: { counts: { claimed: 2, done: 1, skipped: 0, failed: 1, given_up: 0 } },
        failing: [{ subject: `${failing.userId}:contact-a`, attempts: 1, given_up: false }],
        missing: [],
      });
    });
  });

  describe('news.prune and an unconfigured function', () => {
    it('prunes expired signups only, counting the unconfirmed ones, and skips the Resend jobs without a key', async () => {
      const resend: FakeResend = fakeResend();
      const outcome = await rolledBack(async (tx) => {
        for (const expires of [at(HOUR), at(3 * HOUR)]) {
          // oxlint-disable-next-line no-await-in-loop -- two rows
          await tx`
            insert into nett.news_pending (token_hash, email, email_hash, ip_key, consent_version, created_at, expires_at)
            values (${hex64()}, 'prune-sample@nett.test', ${hex64()}, ${hex64()}, 'footer-v1', ${ERA}, ${expires})`;
        }
        const pruned = await runJob(tx, null, 'news.prune', at(2 * HOUR));
        const skipped = await Promise.all(
          ['news.sync_contacts', 'news.welcome', 'news.resend_deletions'].map(async (name) =>
            runJob(tx, null, name, at(2 * HOUR)),
          ),
        );
        const [left] = await tx<{ n: number }[]>`
          select count(*)::int as n from nett.news_pending where created_at = ${ERA}`;
        const [expired] = await tx<{ n: number }[]>`
          select expired as n from nett.news_daily where day = '1990-03-01'`;
        return { pruned, skipped, left: left?.n, expired: expired?.n };
      });
      expect(outcome).toStrictEqual({
        pruned: { counts: { pending: 1 } },
        expired: 1,
        skipped: Array.from({ length: 3 }, () => ({
          outcome: 'skipped',
          counts: {},
          error: 'not_configured',
        })),
        left: 1,
      });
      expect(resend.calls).toStrictEqual([]);
    });
  });
});
