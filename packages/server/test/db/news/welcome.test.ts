/**
 * The welcome's last check before it goes (news/jobs.ts sendClaimedWelcome): a withdrawal between the
 * job's claim and the send gets no welcome, and the reserved send is given back to the day. Same
 * isolation as jobs.test.ts: a rolled-back admin transaction on a 1990 clock (jobs-kit.ts).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from '../../../src/db.ts';
import { sendClaimedWelcome } from '../../../src/news/jobs.ts';
import { fakeResend } from '../../support/resend-fake.ts';
import { inRollback } from '../billing/kit.ts';
import { deleteTestUsers, supabaseAdminSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { ERA, at, claimOneWelcome, jobDeps, poolOf, stateOf, subscriber } from './jobs-kit.ts';
import { HOUR, confirmedUser } from './kit.ts';

describe('the welcome’s last check', () => {
  const users: TestUser[] = [];
  let admin: Sql;

  beforeAll(() => {
    admin = supabaseAdminSql();
  });

  afterAll(async () => {
    await deleteTestUsers(...users);
    await admin.end({ timeout: 5 });
  });

  it('sends nothing to someone who withdrew after the claim, and gives the send back', async () => {
    const user = await confirmedUser('news-welcome-late-withdrawal');
    users.push(user);
    const resend = fakeResend();
    const outcome = await inRollback(
      async (tx) => {
        const sql = poolOf(tx);
        const id = await subscriber(tx, { ownerId: user.userId, welcomeDue: ERA });
        const row = await claimOneWelcome(tx, at(HOUR));
        await tx`select nett.news_record(${id}, 'withdrawn', 'settings', null, null, ${at(HOUR + 1000)}, false)`;
        const ctx = { sql, now: at(HOUR), hasTime: () => true, signal: new AbortController().signal };
        const sent = await sendClaimedWelcome(ctx, jobDeps(resend), row);
        const [day] = await tx<{ n: number }[]>`select nett.news_sent_on(${at(HOUR)}) as n`;
        return { sent, sentToday: day?.n, row: await stateOf(tx, id) };
      },
      { sql: admin },
    );
    expect({
      ...outcome,
      row: [outcome.row?.state, outcome.row?.welcome_sent_at],
      emails: resend.sent,
    }).toStrictEqual({ sent: 'cancelled', sentToday: 0, row: ['withdrawn', null], emails: [] });
  });
});
