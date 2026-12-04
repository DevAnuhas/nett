/**
 * Review-32 (independent, of PR #55): Start over's reset limit. The hour can hold more resets than
 * APP_LIMITS.resetsPerHour (the web's from before the limit was shared, or the operator script's);
 * Retry-After must still be the wait until a reset can succeed. Also: several resets at once with the hour empty, and the guard order
 * at the ends the PR's order test leaves open (the phrase before the limit, the limit before the
 * demo). Each test makes its own users; no shared state.
 *
 * Clock: requests tick a minute from 1 Dec 2026, 10:00 in Colombo. The limit reads the activity log
 * in database time, so past resets are written relative to the database's now().
 */
import { afterAll, describe, expect, it } from 'vitest';
import { createTestUser, deleteTestUsers, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { APP_LIMITS } from '../../src/limits.ts';
import { appApi, errorCode, field, tickingClock } from './kit.ts';
import type { Api, Reply } from './kit.ts';
import { API_START, seedLightUser } from './seed.ts';

const START = { trackFrom: '2026-11-01', confirmation: 'start over' };

/** A Start over made `minutesAgo` minutes ago (the web's, say): the row resetWorkspace writes. */
async function pastReset(user: TestUser, minutesAgo: number): Promise<void> {
  await testSql()`
    insert into nett.audit_log (owner_id, actor_type, action, outcome, detail, at)
    values (${user.userId}, 'web', 'workspace.reset', 'ok', '{}'::jsonb,
            now() - make_interval(mins => ${minutesAgo}))`;
}

async function resetAs(app: Api, user: TestUser, body: unknown = START): Promise<Reply> {
  return app.call(user, 'POST', '/v1/workspace/reset', { body });
}

/** The handler on the seeded users' clock, with a file remover that removes nothing. */
async function api(): Promise<Api> {
  return appApi({ now: tickingClock(API_START), removeOwnerFiles: async () => 0 });
}

function retryMinutes(reply: Reply): number {
  return Math.ceil(Number(reply.headers.get('retry-after')) / 60);
}

describe('review-32: start over’s reset limit', () => {
  const users: TestUser[] = [];

  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function owner(label: string): Promise<TestUser> {
    const seeded = await seedLightUser(label);
    users.push(seeded.user);
    return seeded.user;
  }

  async function demo(label: string): Promise<TestUser> {
    const user = await createTestUser(label);
    users.push(user);
    await testSql()`update nett.profiles set is_demo = true where owner_id = ${user.userId}`;
    return user;
  }

  it('waits until the hour holds fewer than the limit, not until its oldest reset leaves', async () => {
    // Four resets in the last hour: 50, 40, 30 and 10 minutes ago.
    // A reset can succeed once two have left: the one from 40 minutes ago leaves in 20 minutes.
    // After the oldest leaves (10 minutes), three remain and the app still refuses.
    const me = await owner('rv32-retry-after');
    await Promise.all([50, 40, 30, 10].map(async (minutes) => pastReset(me, minutes)));
    const app = await api();
    const reply = await resetAs(app, me);
    expect([reply.status, errorCode(reply)]).toStrictEqual([429, 'rate_limited']);
    expect({ retryMinutes: retryMinutes(reply), message: field(reply, 'error', 'message') }).toStrictEqual({
      retryMinutes: 20,
      message: 'You started over 4 times in the last hour. Try again in 20 minutes.',
    });
  });

  it('lets exactly the limit through when more resets than that arrive at once', async () => {
    const me = await owner('rv32-burst');
    const app = await api();
    const attempts = APP_LIMITS.resetsPerHour + 2;
    const replies = await Promise.all(Array.from({ length: attempts }, async () => resetAs(app, me)));
    const statuses = replies.map((r) => r.status).toSorted((a, b) => a - b);
    expect(statuses).toStrictEqual([
      ...Array.from({ length: APP_LIMITS.resetsPerHour }, () => 200),
      ...Array.from({ length: attempts - APP_LIMITS.resetsPerHour }, () => 429),
    ]);
    const [row] = await testSql()<{ n: number }[]>`
      select count(*)::int as n from nett.audit_log
      where owner_id = ${me.userId} and action = 'workspace.reset'`;
    expect(row?.n).toBe(APP_LIMITS.resetsPerHour);
  });

  it('checks the phrase before the limit, and the limit before the demo', async () => {
    const me = await owner('rv32-order-phrase');
    const theDemo = await demo('rv32-order-demo');
    await Promise.all([10, 20, 30].map(async (minutes) => pastReset(me, minutes)));
    await Promise.all([10, 20, 30].map(async (minutes) => pastReset(theDemo, minutes)));
    const app = await api();
    const badPhrase = await resetAs(app, me, { ...START, confirmation: 'start' });
    const demoAtLimit = await resetAs(app, theDemo);
    expect([badPhrase, demoAtLimit].map((r) => [r.status, errorCode(r)])).toStrictEqual([
      [400, 'invalid_input'],
      [429, 'rate_limited'],
    ]);
  });
});
