/**
 * Start over is the same on the web and the iPhone: the limit and the lock on the owner's profile
 * are the shared use-case's (workspace.resetWorkspace), so both callers share them.
 *
 * The web's path is its Settings action's (mutate: audited 'web.start_over' around the use-case);
 * the app's is the real handler. Before the shared lock the app locked the profile first and the
 * web last, so the two at the same moment could deadlock (40P01): one answered 500. Each test makes
 * its own users.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { workspace } from '@nett/server';
import { NettError } from '@nett/server/errors.ts';
import { deleteTestUsers, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { asWeb } from '../../../server/test/db/web-path.ts';
import { appApi, errorCode, field, tickingClock } from './kit.ts';
import type { Api, Reply } from './kit.ts';
import { API_START, seedLightUser } from './seed.ts';

const START = { trackFrom: '2026-11-01', confirmation: 'start over' };

/** Start over from the web: 'ok', or the code it was refused with. Anything else fails the test. */
async function webReset(user: TestUser): Promise<string> {
  try {
    await asWeb(user, { action: 'start_over', now: API_START }, async (ctx) =>
      workspace.resetWorkspace(ctx, { trackFrom: START.trackFrom }),
    );
    return 'ok';
  } catch (error) {
    if (error instanceof NettError) return error.code;
    throw error;
  }
}

async function appReset(app: Api, user: TestUser): Promise<Reply> {
  return app.call(user, 'POST', '/v1/workspace/reset', { body: START });
}

/** Each caller's Start over row (the web's and the app's), as `action,outcome,error`, oldest first. */
async function startOverRows(user: TestUser): Promise<string[]> {
  const rows = await testSql()<{ action: string; outcome: string; error: string | null }[]>`
    select action, outcome, detail->>'error' as error from nett.audit_log
    where owner_id = ${user.userId} and action in ('app.reset_workspace', 'web.start_over')
    order by id`;
  return rows.map((r) => `${r.action},${r.outcome},${r.error ?? '-'}`);
}

async function api(): Promise<Api> {
  return appApi({ now: tickingClock(API_START), removeOwnerFiles: async () => 0 });
}

describe('start over on the web and the iPhone at once', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function owner(label: string): Promise<TestUser> {
    const seeded = await seedLightUser(label);
    users.push(seeded.user);
    return seeded.user;
  }

  it('lets a web reset and an app reset of one owner through together, never a deadlock', async () => {
    const owners = await Promise.all(['a', 'b', 'c', 'd'].map(async (x) => owner(`parity-race-${x}`)));
    const app = await api();
    const results = [];
    for (const me of owners) {
      // oxlint-disable-next-line no-await-in-loop -- one owner at a time, its two resets at once
      const [web, phone] = await Promise.all([webReset(me), appReset(app, me)]);
      results.push([web, phone.status]);
    }
    expect(results).toStrictEqual(owners.map(() => ['ok', 200]));
    const logged = await Promise.all(owners.map(async (me) => startOverRows(me)));
    expect(logged.map((rows) => rows.toSorted())).toStrictEqual(
      owners.map(() => ['app.reset_workspace,ok,-', 'web.start_over,ok,-']),
    );
  });

  it('counts the web’s resets toward the app’s limit, and the app’s toward the web’s', async () => {
    const me = await owner('parity-limit');
    const app = await api();
    const firstWeb = await webReset(me);
    const firstApp = await appReset(app, me);
    const allowed = [firstWeb, firstApp.status, await webReset(me)];
    const refusedApp = await appReset(app, me);
    const refusedWeb = await webReset(me);
    expect({
      allowed,
      app: [refusedApp.status, errorCode(refusedApp), field(refusedApp, 'error', 'message')],
      waitMinutes: Math.ceil(Number(refusedApp.headers.get('retry-after')) / 60),
      web: refusedWeb,
    }).toStrictEqual({
      allowed: ['ok', 200, 'ok'],
      app: [429, 'rate_limited', 'You started over 3 times in the last hour. Try again in 60 minutes.'],
      waitMinutes: 60,
      web: 'rate_limited',
    });
    const logged = await startOverRows(me);
    const refusals = logged.filter((row) => !row.includes(',ok,'));
    expect(refusals.toSorted()).toStrictEqual([
      'app.reset_workspace,denied,rate_limited',
      'web.start_over,denied,rate_limited',
    ]);
  });
});
