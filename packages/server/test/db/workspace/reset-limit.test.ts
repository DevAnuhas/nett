/**
 * Start over's limit and lock order, in the shared use-case (workspace.resetWorkspace), so the web,
 * the app API and the operator script get the same guard: at most RESETS_PER_HOUR resets per owner
 * in the last hour, whoever started them, counted under a lock on the owner's profile that is taken
 * before anything is read or wiped. Each test makes its own users.
 *
 * Clock: the limit reads the activity log in database time, so past resets are written relative to
 * the database's now(); the use-case's own clock (the first day's "today") is NOW.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { APP_ACTOR_LABEL } from '../../../src/app-actor.ts';
import type { Actor } from '../../../src/db.ts';
import { NettError } from '../../../src/errors.ts';
import { RESETS_PER_HOUR, resetWorkspace, workspaceCounts } from '../../../src/workspace.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { asWeb, webAudit } from '../web-path.ts';

const NOW = new Date('2026-12-04T10:00:00+05:30');
const DAY = '2026-11-01';
/** The app API's actor: a web sign-in labelled as the iPhone app (packages/app-api auth.ts). */
const APP: Partial<Actor> = { label: APP_ACTOR_LABEL, id: 'app-session' };

/** A Start over made `minutesAgo` minutes ago: the row resetWorkspace writes. */
async function pastReset(user: TestUser, minutesAgo: number): Promise<void> {
  await testSql()`
    insert into nett.audit_log (owner_id, actor_type, action, outcome, detail, at)
    values (${user.userId}, 'web', 'workspace.reset', 'ok', '{}'::jsonb,
            now() - make_interval(mins => ${minutesAgo}))`;
}

/** Start over as the web's Settings action runs it: mutate's audited 'web.start_over'. */
async function webReset(user: TestUser, trackFrom = DAY): Promise<unknown> {
  return asWeb(user, { action: 'start_over', now: NOW }, async (ctx) => resetWorkspace(ctx, { trackFrom }));
}

/** Start over as the app API's route runs it: the same use-case, as the app's actor. */
async function appReset(user: TestUser, trackFrom = DAY): Promise<unknown> {
  return asUser(user, async (ctx) => resetWorkspace(ctx, { trackFrom }), { actor: APP, now: NOW });
}

interface Refusal {
  code: string;
  message: string;
  retryMinutes: number | null;
}

/** What a reset came to: 'ok', or the NettError it was refused with. Anything else fails the test. */
async function outcome(run: () => Promise<unknown>): Promise<'ok' | Refusal> {
  try {
    await run();
    return 'ok';
  } catch (error) {
    if (!(error instanceof NettError)) throw error;
    const wait = error.detail?.retryAfter;
    return {
      code: error.code,
      message: error.message,
      retryMinutes: typeof wait === 'number' ? Math.ceil(wait / 60) : null,
    };
  }
}

async function codeOf(run: () => Promise<unknown>): Promise<string> {
  const result = await outcome(run);
  return result === 'ok' ? 'ok' : result.code;
}

/** Rows per wiped table: what a refused reset must leave as it was. */
async function wipedRows(user: TestUser): Promise<Record<string, number>> {
  const counts = await asUser(user, async (ctx) => workspaceCounts(ctx));
  return Object.fromEntries(counts.wiped.map((t) => [t.table, t.rows]));
}

async function resetsLogged(user: TestUser): Promise<number> {
  const [row] = await testSql()<{ n: number }[]>`
    select count(*)::int as n from nett.audit_log where owner_id = ${user.userId} and action = 'workspace.reset'`;
  return row?.n ?? 0;
}

/** A place of the owner's own, so a refused reset has something it must not wipe. */
async function withAPlace(user: TestUser): Promise<void> {
  await testSql()`
    insert into nett.accounts (owner_id, kind, name, currency) values (${user.userId}, 'bank', 'Sample bank', 'LKR')`;
}

describe('start over: one limit and one lock order, whoever calls', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function owner(label: string): Promise<TestUser> {
    const user = await createTestUser(label);
    users.push(user);
    await withAPlace(user);
    return user;
  }

  it('is three resets an hour', () => {
    expect(RESETS_PER_HOUR).toBe(3);
  });

  it('counts the web’s and the app’s resets together, then refuses the next with the wait, wiping nothing', async () => {
    const me = await owner('limit-shared');
    await pastReset(me, 30);
    await expect(outcome(async () => appReset(me))).resolves.toBe('ok');
    await expect(outcome(async () => webReset(me))).resolves.toBe('ok');
    await withAPlace(me);
    const before = await wipedRows(me);
    const refused = {
      app: await outcome(async () => appReset(me)),
      web: await outcome(async () => webReset(me)),
    };
    const words = {
      code: 'rate_limited',
      message: 'You started over 3 times in the last hour. Try again in 30 minutes.',
      retryMinutes: 30,
    };
    expect(refused).toStrictEqual({ app: words, web: words });
    expect([await wipedRows(me), await resetsLogged(me)]).toStrictEqual([before, RESETS_PER_HOUR]);
  });

  it('waits until the hour holds fewer than the limit, not until its oldest reset leaves', async () => {
    // Four in the hour (the operator script, or resets from before the shared limit): 50, 40, 30
    // and 10 minutes ago. One more can go once two have left: the one 40 minutes ago, in 20 minutes.
    const me = await owner('limit-wait');
    await Promise.all([50, 40, 30, 10].map(async (minutes) => pastReset(me, minutes)));
    await expect(outcome(async () => webReset(me))).resolves.toStrictEqual({
      code: 'rate_limited',
      message: 'You started over 4 times in the last hour. Try again in 20 minutes.',
      retryMinutes: 20,
    });
  });

  it('says a wait under a minute as one minute', async () => {
    const me = await owner('limit-last-minute');
    await testSql()`
      insert into nett.audit_log (owner_id, actor_type, action, outcome, detail, at)
      select ${me.userId}, 'web', 'workspace.reset', 'ok', '{}'::jsonb, now() - interval '59 minutes 50 seconds'
      from generate_series(1, ${RESETS_PER_HOUR})`;
    await expect(outcome(async () => webReset(me))).resolves.toStrictEqual({
      code: 'rate_limited',
      message: 'You started over 3 times in the last hour. Try again in 1 minute.',
      retryMinutes: 1,
    });
  });

  it('counts only the last hour’s resets', async () => {
    const me = await owner('limit-hour');
    await Promise.all([61, 75, 90].map(async (minutes) => pastReset(me, minutes)));
    await expect(codeOf(async () => webReset(me))).resolves.toBe('ok');
  });

  it('counts only resets that happened: a refused one is not logged and does not count', async () => {
    const me = await owner('limit-refused');
    await pastReset(me, 10);
    await pastReset(me, 20);
    await expect(codeOf(async () => webReset(me, '2026-12-05'))).resolves.toBe('invalid_input');
    await expect(codeOf(async () => webReset(me))).resolves.toBe('ok');
  });

  it('audits the web’s refusal as denied, as every refusal the system chose', async () => {
    const me = await owner('limit-audit');
    await Promise.all([10, 20, 30].map(async (minutes) => pastReset(me, minutes)));
    await expect(codeOf(async () => webReset(me))).resolves.toBe('rate_limited');
    const rows = await webAudit(me, 'start_over');
    expect(rows.map((r) => [r.outcome, r.detail.error])).toStrictEqual([['denied', 'rate_limited']]);
  });

  it('checks the limit before the first day and the demo, and those as before under it', async () => {
    const limited = await owner('limit-order');
    const limitedDemo = await owner('limit-order-demo');
    const fresh = await owner('limit-order-fresh');
    const freshDemo = await owner('limit-order-fresh-demo');
    await testSql()`update nett.profiles set is_demo = true where owner_id = any(${[limitedDemo.userId, freshDemo.userId]}::uuid[])`;
    await Promise.all(
      [limited, limitedDemo].flatMap((user) => [10, 20, 30].map(async (minutes) => pastReset(user, minutes))),
    );
    expect({
      limitedLaterDay: await codeOf(async () => webReset(limited, '2026-12-05')),
      limitedDemo: await codeOf(async () => webReset(limitedDemo)),
      laterDay: await codeOf(async () => webReset(fresh, '2026-12-05')),
      demo: await codeOf(async () => webReset(freshDemo)),
    }).toStrictEqual({
      limitedLaterDay: 'rate_limited',
      limitedDemo: 'rate_limited',
      laterDay: 'invalid_input',
      demo: 'permission_denied',
    });
  });

  it('lets exactly the limit through when more resets than that arrive at once', async () => {
    const me = await owner('limit-burst');
    // Five at once, from both callers: two more than the limit.
    const callers = [webReset, appReset, webReset, appReset, webReset];
    const codes = await Promise.all(callers.map(async (reset) => codeOf(async () => reset(me))));
    expect(codes.toSorted((a, b) => a.localeCompare(b))).toStrictEqual([
      ...Array.from({ length: RESETS_PER_HOUR }, () => 'ok'),
      ...Array.from({ length: callers.length - RESETS_PER_HOUR }, () => 'rate_limited'),
    ]);
    await expect(resetsLogged(me)).resolves.toBe(RESETS_PER_HOUR);
  });

  it('never deadlocks a web and an app reset of the same owner at once: both go through', async () => {
    // Each owner gets the two at the same moment, several owners in a row; a deadlock (40P01)
    // would reject one of them, and outcome() rethrows anything but a NettError.
    const owners = await Promise.all(['a', 'b', 'c', 'd'].map(async (x) => owner(`limit-race-${x}`)));
    const results = [];
    for (const me of owners) {
      // oxlint-disable-next-line no-await-in-loop -- one owner at a time, the two resets at once
      results.push(await Promise.all([outcome(async () => webReset(me)), outcome(async () => appReset(me))]));
    }
    expect(results).toStrictEqual(owners.map(() => ['ok', 'ok']));
  });
});
