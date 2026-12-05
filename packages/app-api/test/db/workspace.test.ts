/**
 * Start over through the app API (docs/ios/API.md "Start over"): the web's reset
 * (workspace.resetWorkspace) behind the web's typed phrase, refusing the demo as the web does,
 * removing the stored files after the commit as the web does; and the reset limit. Each test makes
 * its own users (the light seed: places, a wallet balance and a device), so the tests share no state.
 *
 * Clocks: requests tick a minute from 1 Dec 2026, 10:00 in Colombo (today is 1 Dec). The reset
 * limit reads the activity log in database time, as resetWorkspace stamps it.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { access, workspace } from '@nett/server';
import { resolveDeviceToken } from '@nett/server/system.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import {
  appApi,
  appAudit,
  auditOutcomes,
  buildRequest,
  endSessions,
  errorCode,
  field,
  items,
  readReply,
  tickingClock,
} from './kit.ts';
import type { Api, Reply } from './kit.ts';
import { API_START, seedLightUser } from './seed.ts';

const TODAY = '2026-12-01';
const START = { trackFrom: '2026-11-01', confirmation: 'Start over ' };

/** The handler on the seeded users' clock, with the given file remover and error sink. */
async function api(opts: Parameters<typeof appApi>[0] = {}): Promise<Api> {
  return appApi({ now: tickingClock(API_START), ...opts });
}

/** label -> what that line of the Deletes list holds, in the web's words (null: nothing yet). */
function deleteSummaries(reply: Reply): Record<string, unknown> {
  return Object.fromEntries(
    items(reply, 'deletes').map((l) => [String(field(l, 'label')), field(l, 'summary')]),
  );
}

function labels(reply: Reply, list: 'deletes' | 'keeps'): unknown[] {
  return items(reply, list).map((l) => field(l, 'label'));
}

/**
 * Rows of the tables a reset wipes, read as the owner: what "nothing was wiped" compares (the
 * request counter and the activity log, both kept, move with every call).
 */
async function wipedRows(user: TestUser): Promise<Record<string, number>> {
  const counts = await asUser(user, async (ctx) => workspace.workspaceCounts(ctx));
  return Object.fromEntries(counts.wiped.map((t) => [t.table, t.rows]));
}

async function keptRows(user: TestUser): Promise<Record<string, number>> {
  const counts = await asUser(user, async (ctx) => workspace.workspaceCounts(ctx));
  return Object.fromEntries(counts.kept.map((t) => [t.table, t.rows]));
}

/** A start over the web made `minutesAgo` minutes ago: the row resetWorkspace writes. */
async function pastReset(user: TestUser, minutesAgo: number): Promise<void> {
  await testSql()`
    insert into nett.audit_log (owner_id, actor_type, action, outcome, detail, at)
    values (${user.userId}, 'web', 'workspace.reset', 'ok', '{}'::jsonb,
            now() - make_interval(mins => ${minutesAgo}))`;
}

interface RemoverCall {
  userId: string;
  /** The first day nett counts as the database had it when the remover ran. */
  trackFrom: string | null;
}

/** A file remover that records who it ran for, and what the database said at that moment. */
function recordingRemover(): { calls: RemoverCall[]; remove: (userId: string) => Promise<number> } {
  const calls: RemoverCall[] = [];
  return {
    calls,
    remove: async (userId) => {
      const [row] = await testSql()<{ track_from: string | null }[]>`
        select track_from::text as track_from from nett.profiles where owner_id = ${userId}`;
      calls.push({ userId, trackFrom: row?.track_from ?? null });
      return 2;
    },
  };
}

/** An error sink, and the messages it received. */
function errorSink(): { reported: unknown[]; messages: () => string[]; onError: (error: unknown) => void } {
  const reported: unknown[] = [];
  return {
    reported,
    messages: () => reported.map((e) => (e instanceof Error ? e.message : String(e))),
    onError: (error) => {
      reported.push(error);
    },
  };
}

/**
 * Rows Supabase Auth keeps for the person, in every `auth` table with a `user_id` (sessions, and
 * passkeys and factors where the stack has them), plus the user itself. A reset is the ledger's:
 * none of these may move.
 */
async function authRows(user: TestUser): Promise<Record<string, number>> {
  const tables = await testSql()<{ table_name: string }[]>`
    select table_name from information_schema.columns
    where table_schema = 'auth' and column_name = 'user_id' order by table_name`;
  const counts = await Promise.all(
    tables.map(async ({ table_name: table }) => {
      const [row] = await testSql()<{ n: number }[]>`
        select count(*)::int as n from ${testSql()(`auth.${table}`)} where user_id = ${user.userId}`;
      return [table, row?.n ?? -1] as const;
    }),
  );
  const [users] = await testSql()<
    { n: number }[]
  >`select count(*)::int as n from auth.users where id = ${user.userId}`;
  return { ...Object.fromEntries(counts), users: users?.n ?? -1 };
}

/** The settings GET /v1/me shows that are not the ledger's. */
function settingsOf(reply: Reply): Record<string, unknown> {
  const keys = [
    'email',
    'displayName',
    'baseCurrency',
    'timeZone',
    'pushThresholdMajor',
    'digestHour',
    'cashCheckWeekday',
  ];
  return Object.fromEntries(keys.map((key) => [key, field(reply, key)]));
}

async function resetAs(app: Api, user: TestUser, body: unknown = START): Promise<Reply> {
  return app.call(user, 'POST', '/v1/workspace/reset', { body });
}

describe('start over', () => {
  const users: TestUser[] = [];

  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function owner(label: string): Promise<TestUser> {
    const seeded = await seedLightUser(label);
    users.push(seeded.user);
    return seeded.user;
  }

  async function plain(label: string): Promise<TestUser> {
    const user = await createTestUser(label);
    users.push(user);
    return user;
  }

  async function demo(label: string): Promise<TestUser> {
    const user = await plain(label);
    await testSql()`update nett.profiles set is_demo = true where owner_id = ${user.userId}`;
    return user;
  }

  describe('get /v1/workspace', () => {
    it('lists what Start over deletes and keeps in the web’s words, in its order', async () => {
      const me = await owner('app-ws-view');
      const app = await api();
      const reply = await app.call(me, 'GET', '/v1/workspace');
      expect(reply.status).toBe(200);
      expect(labels(reply, 'deletes')).toStrictEqual(workspace.startOverList('wiped'));
      expect(labels(reply, 'keeps')).toStrictEqual(workspace.startOverList('kept'));
      // A read: nothing in the activity log.
      await expect(appAudit(me)).resolves.toStrictEqual([]);
    });

    it('still lists what Start over deletes, without counts, when they cannot be read, and logs it once', async () => {
      const me = await owner('app-ws-view-uncounted');
      const logged: unknown[] = [];
      const app = await api({
        // Fails as a database statement does, aborting its savepoint (the profile is read after it).
        countStartOverThings: async (ctx) => {
          await ctx.tx`select 1 / 0`;
          return workspace.countStartOverThings(ctx);
        },
        onError: (error) => {
          logged.push(error);
        },
      });
      const reply = await app.call(me, 'GET', '/v1/workspace');
      expect(reply.status).toBe(200);
      expect(items(reply, 'deletes')).toStrictEqual(
        workspace.startOverList('wiped').map((label) => ({ label, summary: null })),
      );
      // Read after the failed count: the transaction is still usable.
      expect(reply.body).toMatchObject({
        trackFrom: null,
        defaultTrackFrom: TODAY,
        today: TODAY,
        isDemo: false,
      });
      expect(logged.map(String)).toStrictEqual(['Error: start over counts: division by zero']);
    });

    it('says what each deleted line holds in the web’s words, and gives the picker’s days and the phrase', async () => {
      const me = await owner('app-ws-view-counts');
      const app = await api();
      const reply = await app.call(me, 'GET', '/v1/workspace');
      // The web's own lines and counts for the same owner: counts of things, no table rows.
      const web = await asUser(me, async (ctx) =>
        workspace.startOverCountText(await workspace.countStartOverThings(ctx)),
      );
      expect(items(reply, 'deletes')).toStrictEqual(web);
      // Never an empty comparison: the light seed has two accounts (a bank and a wallet) and two people
      // (null fails too).
      expect(deleteSummaries(reply)['Your accounts, categories and people']).toMatch(/account.*people/u);
      expect(deleteSummaries(reply)).toMatchObject({
        'Questions and rules': null,
        'Alerts already sent': null,
      });
      // Kept lines are labels only: their tables are counters and the activity log.
      expect(items(reply, 'keeps')).toStrictEqual(
        workspace.startOverList('kept').map((label) => ({ label })),
      );
      expect(reply.body).toMatchObject({
        trackFrom: null,
        defaultTrackFrom: TODAY,
        today: TODAY,
        phrase: 'start over',
        isDemo: false,
      });
    });

    it('gives the demo its lists, and says it is the demo', async () => {
      const app = await api();
      const reply = await app.call(await demo('app-ws-view-demo'), 'GET', '/v1/workspace');
      expect(reply.status).toBe(200);
      expect(reply.body).toMatchObject({ isDemo: true, phrase: 'start over' });
    });
  });

  describe('post /v1/workspace/reset', () => {
    it('wipes the ledger as the web does, counts from the day sent, then removes the files', async () => {
      const me = await owner('app-ws-reset');
      const before = await wipedRows(me);
      const files = recordingRemover();
      const app = await api({ removeOwnerFiles: files.remove });
      const reply = await resetAs(app, me);
      expect(reply.body).toMatchObject({
        trackFrom: '2026-11-01',
        deleted: { accounts: before.accounts, transactions: before.transactions },
      });
      // The files went after the commit: the remover already saw the new first day.
      expect(files.calls).toStrictEqual([{ userId: me.userId, trackFrom: '2026-11-01' }]);
      // What is left is what a new owner has.
      const newOwner = await plain('app-ws-reset-fresh');
      await expect(wipedRows(me)).resolves.toStrictEqual(await wipedRows(newOwner));
    });

    it('keeps this iPhone’s text capture working, and setup starts again as on the web', async () => {
      const me = await owner('app-ws-reset-phone');
      const phone = await asUser(me, async (ctx) => access.createDevice(ctx, 'Sample iPhone 2'));
      const kept = await keptRows(me);
      const app = await api({ removeOwnerFiles: recordingRemover().remove });
      await resetAs(app, me);
      // The phone's token still resolves to the owner: Save to nett keeps sending.
      await expect(resolveDeviceToken(testSql(), phone.token)).resolves.toMatchObject({
        userId: me.userId,
        deviceId: phone.item.id,
      });
      await expect(keptRows(me)).resolves.toMatchObject({
        devices: kept.devices,
        agent_tokens: kept.agent_tokens,
      });
      // The device is kept, so its setup step stays done; everything else starts again.
      const profile = await app.call(me, 'GET', '/v1/me');
      expect(profile.body).toMatchObject({
        trackFrom: '2026-11-01',
        onboarding: {
          accountsDone: false,
          shortcutDone: true,
          firstImportDone: false,
          dismissed: false,
          continued: { accountsDone: false, shortcutDone: false, firstImportDone: false, agentDone: false },
        },
      });
    });

    it('is logged as the web logs it: the reset’s own row, and the app’s around it (counts only)', async () => {
      const me = await owner('app-ws-reset-audit');
      const app = await api({ removeOwnerFiles: recordingRemover().remove });
      const reply = await resetAs(app, me);
      const deletedTotal = Number(field(reply, 'deletedTotal'));
      const rows = await appAudit(me);
      expect(rows.map((r) => [r.action, r.outcome, r.actor_type])).toStrictEqual([
        ['workspace.reset', 'ok', 'web'],
        ['app.reset_workspace', 'ok', 'web'],
      ]);
      expect(rows.map((r) => r.detail)).toStrictEqual([
        expect.objectContaining({ trackFrom: '2026-11-01', deletedTotal }),
        { deleted: deletedTotal },
      ]);
    });

    it('refuses without the typed phrase, before anything is wiped (audited, no files touched)', async () => {
      const me = await owner('app-ws-reset-phrase');
      const before = await wipedRows(me);
      const files = recordingRemover();
      const app = await api({ removeOwnerFiles: files.remove });
      const replies = [
        await resetAs(app, me, { trackFrom: '2026-11-01', confirmation: 'start' }),
        await resetAs(app, me, { trackFrom: '2026-11-01', confirmation: 'start over now' }),
        await resetAs(app, me, { trackFrom: '2026-11-01', confirmation: '' }),
      ];
      expect(replies.map((r) => [r.status, field(r, 'error', 'message')])).toStrictEqual(
        Array.from({ length: 3 }, () => [400, 'Type start over to confirm.']),
      );
      const missing = await resetAs(app, me, { trackFrom: '2026-11-01' });
      expect([missing.status, files.calls]).toStrictEqual([400, []]);
      await expect(wipedRows(me)).resolves.toStrictEqual(before);
      await expect(auditOutcomes(me)).resolves.toStrictEqual(
        Array.from({ length: 4 }, () => ['app.reset_workspace', 'error', 'invalid_input']),
      );
    });

    it('refuses a first day after today or not a date, as the web, changing nothing', async () => {
      const me = await owner('app-ws-reset-day');
      const before = await wipedRows(me);
      const files = recordingRemover();
      const app = await api({ removeOwnerFiles: files.remove });
      const later = await resetAs(app, me, { trackFrom: '2026-12-02', confirmation: 'start over' });
      const unreal = await resetAs(app, me, { trackFrom: '2026-11-31', confirmation: 'start over' });
      expect([later.status, field(later, 'error', 'message'), unreal.status]).toStrictEqual([
        400,
        'nett can start counting today or earlier, not later',
        400,
      ]);
      expect(files.calls).toStrictEqual([]);
      await expect(wipedRows(me)).resolves.toStrictEqual(before);
    });

    it('refuses the demo as the web does, and removes nothing', async () => {
      const user = await demo('app-ws-reset-demo');
      const files = recordingRemover();
      const app = await api({ removeOwnerFiles: files.remove });
      const reply = await resetAs(app, user);
      expect([reply.status, errorCode(reply), field(reply, 'error', 'message')]).toStrictEqual([
        403,
        'permission_denied',
        'Start over is not available in the demo workspace',
      ]);
      expect(files.calls).toStrictEqual([]);
      await expect(auditOutcomes(user)).resolves.toStrictEqual([
        ['app.reset_workspace', 'denied', 'permission_denied'],
      ]);
    });

    it('allows three resets an hour, the web’s included, then answers 429 with Retry-After', async () => {
      const me = await owner('app-ws-reset-limit');
      await pastReset(me, 30);
      await pastReset(me, 10);
      const files = recordingRemover();
      const app = await api({ removeOwnerFiles: files.remove });
      const third = await resetAs(app, me);
      const before = await wipedRows(me);
      const fourth = await resetAs(app, me);
      expect([
        third.status,
        fourth.status,
        errorCode(fourth),
        field(fourth, 'error', 'message'),
      ]).toStrictEqual([
        200,
        429,
        'rate_limited',
        'You started over 3 times in the last hour. Try again in 30 minutes.',
      ]);
      // The oldest of the three leaves the hour in about 30 minutes.
      expect(Math.ceil(Number(fourth.headers.get('retry-after')) / 60)).toBe(30);
      await expect(wipedRows(me)).resolves.toStrictEqual(before);
      expect(files.calls.map((c) => c.userId)).toStrictEqual([me.userId]);
      await expect(auditOutcomes(me)).resolves.toStrictEqual([
        ['workspace.reset', 'ok', '-'],
        ['app.reset_workspace', 'ok', '-'],
        ['app.reset_workspace', 'denied', 'rate_limited'],
      ]);
    });

    it('says when a reset is allowed again with more than the limit in the hour: when enough have left it', async () => {
      const me = await owner('app-ws-reset-retry-after');
      // Four in the hour (more than the limit lets through now): 50, 40, 30 and 10 minutes ago.
      await Promise.all([50, 40, 30, 10].map(async (minutes) => pastReset(me, minutes)));
      const app = await api({ removeOwnerFiles: recordingRemover().remove });
      const refused = await resetAs(app, me);
      const retryAfter = Number(refused.headers.get('retry-after'));
      // Back under the limit once the one 40 minutes ago leaves the hour: in 20 minutes, not 10.
      expect([refused.status, Math.ceil(retryAfter / 60), field(refused, 'error', 'message')]).toStrictEqual([
        429,
        20,
        'You started over 4 times in the last hour. Try again in 20 minutes.',
      ]);
    });

    it('counts only the last hour’s resets', async () => {
      const me = await owner('app-ws-reset-hour');
      await pastReset(me, 61);
      await pastReset(me, 75);
      await pastReset(me, 90);
      const app = await api({ removeOwnerFiles: recordingRemover().remove });
      const reply = await resetAs(app, me);
      expect(reply.status).toBe(200);
    });

    it('lets one of two resets at once through when only one is left in the hour', async () => {
      const me = await owner('app-ws-reset-race');
      await pastReset(me, 20);
      await pastReset(me, 5);
      const files = recordingRemover();
      const app = await api({ removeOwnerFiles: files.remove });
      const replies = await Promise.all([resetAs(app, me), resetAs(app, me)]);
      expect(replies.map((r) => r.status).toSorted((a, b) => a - b)).toStrictEqual([200, 429]);
      expect(files.calls).toHaveLength(1);
    });

    it('says the reset happened when the files cannot be removed, and reports why', async () => {
      const me = await owner('app-ws-reset-files-fail');
      const errors = errorSink();
      const failure = new Error('storage delete failed: 503');
      const app = await api({
        removeOwnerFiles: async () => {
          throw failure;
        },
        onError: errors.onError,
      });
      const reply = await resetAs(app, me);
      expect(reply.status).toBe(200);
      // Traceable: the log says Start over and whose files, never a path; the activity
      // log records the outcome after the reset's own rows.
      expect(errors.messages()).toStrictEqual([
        `start over: the stored files of ${me.userId} stayed (storage delete failed: 503)`,
      ]);
      expect(failure.message).toBe('storage delete failed: 503');
      await expect(auditOutcomes(me)).resolves.toStrictEqual([
        ['workspace.reset', 'ok', '-'],
        ['app.reset_workspace', 'ok', '-'],
        ['app.reset_workspace_files', 'error', 'storage_failed'],
      ]);
      const profile = await app.call(me, 'GET', '/v1/me');
      expect(field(profile, 'trackFrom')).toBe('2026-11-01');
    });

    it('reports that the files stayed when the function has no Storage key', async () => {
      const me = await owner('app-ws-reset-no-storage');
      const errors = errorSink();
      const app = await api({ onError: errors.onError });
      const reply = await resetAs(app, me);
      expect(reply.status).toBe(200);
      expect(errors.messages()).toStrictEqual([
        `start over: the stored files of ${me.userId} stayed (no Storage key)`,
      ]);
      await expect(auditOutcomes(me)).resolves.toStrictEqual([
        ['workspace.reset', 'ok', '-'],
        ['app.reset_workspace', 'ok', '-'],
        ['app.reset_workspace_files', 'error', 'no_storage_key'],
      ]);
    });

    it('touches only the signed-in owner', async () => {
      const me = await owner('app-ws-reset-me');
      const other = await owner('app-ws-reset-other');
      const before = { wiped: await wipedRows(other), kept: await keptRows(other) };
      const app = await api({ removeOwnerFiles: recordingRemover().remove });
      const reply = await resetAs(app, me);
      expect(reply.status).toBe(200);
      await expect(wipedRows(other)).resolves.toStrictEqual(before.wiped);
      await expect(keptRows(other)).resolves.toStrictEqual(before.kept);
    });

    it('checks in this order: the phrase, the reset limit, the first day, the demo; each refusal wipes nothing', async () => {
      const me = await owner('app-ws-order');
      const theDemo = await demo('app-ws-order-demo');
      const before = await wipedRows(me);
      const files = recordingRemover();
      const app = await api({ removeOwnerFiles: files.remove });
      const late = '2026-12-02';
      const phraseFirst = await resetAs(app, theDemo, { trackFrom: late, confirmation: 'start' });
      const dayBeforeDemo = await resetAs(app, theDemo, { trackFrom: late, confirmation: 'start over' });
      const demoLast = await resetAs(app, theDemo, START);
      await Promise.all([10, 20, 30].map(async (minutes) => pastReset(me, minutes)));
      const limitBeforeDay = await resetAs(app, me, { trackFrom: late, confirmation: 'start over' });
      expect(
        [phraseFirst, dayBeforeDemo, demoLast, limitBeforeDay].map((r) => [r.status, errorCode(r)]),
      ).toStrictEqual([
        [400, 'invalid_input'],
        [400, 'invalid_input'],
        [403, 'permission_denied'],
        [429, 'rate_limited'],
      ]);
      expect([
        field(phraseFirst, 'error', 'message'),
        field(dayBeforeDemo, 'error', 'message'),
      ]).toStrictEqual([
        'Type start over to confirm.',
        'nett can start counting today or earlier, not later',
      ]);
      expect(files.calls).toStrictEqual([]);
      await expect(wipedRows(me)).resolves.toStrictEqual(before);
    });

    it('keeps the person signed in and all that is not the ledger: Auth’s rows, agent tokens, devices, settings', async () => {
      const me = await owner('app-ws-kept');
      await asUser(me, async (ctx) => access.createAgentToken(ctx, { name: 'Sample agent', scope: 'read' }));
      const app = await api({ removeOwnerFiles: recordingRemover().remove });
      const meBefore = await app.call(me, 'GET', '/v1/me');
      const before = { auth: await authRows(me), kept: await keptRows(me), settings: settingsOf(meBefore) };
      const reset = await resetAs(app, me);
      // The same token, after the reset: the session (and with it the person) is still signed in.
      const meAfter = await app.call(me, 'GET', '/v1/me');
      const after = { auth: await authRows(me), kept: await keptRows(me), settings: settingsOf(meAfter) };
      expect([reset.status, meAfter.status]).toStrictEqual([200, 200]);
      expect(before.kept).toMatchObject({ agent_tokens: 1, devices: 1 });
      expect(before.auth).toMatchObject({ users: 1, sessions: 1 });
      expect({
        auth: after.auth,
        agentTokens: after.kept.agent_tokens,
        devices: after.kept.devices,
        settings: after.settings,
      }).toStrictEqual({
        auth: before.auth,
        agentTokens: before.kept.agent_tokens,
        devices: before.kept.devices,
        settings: before.settings,
      });
    });

    it('is safe to retry: the same reset again ends in the same state, and is logged again', async () => {
      const me = await owner('app-ws-retry');
      const files = recordingRemover();
      const app = await api({ removeOwnerFiles: files.remove });
      const first = await resetAs(app, me);
      const afterFirst = await wipedRows(me);
      const second = await resetAs(app, me);
      expect([first.status, second.status, field(second, 'trackFrom')]).toStrictEqual([
        200,
        200,
        '2026-11-01',
      ]);
      await expect(wipedRows(me)).resolves.toStrictEqual(afterFirst);
      expect(files.calls.map((call) => call.userId)).toStrictEqual([me.userId, me.userId]);
      const audit = await appAudit(me);
      const resets = audit.filter((row) => row.action === 'workspace.reset');
      expect(resets).toHaveLength(2);
    });

    it('refuses a reset from a signed-out session with 401 before anything runs: nothing wiped, logged or removed', async () => {
      const me = await owner('app-ws-ended');
      const files = recordingRemover();
      const app = await api({ removeOwnerFiles: files.remove });
      const { token } = await app.signIn(me);
      await endSessions(me);
      const before = await wipedRows(me);
      const reply = await readReply(
        await app.handler(buildRequest(token, 'POST', '/v1/workspace/reset', { body: START })),
      );
      expect([reply.status, errorCode(reply), files.calls]).toStrictEqual([401, 'unauthorized', []]);
      await expect(wipedRows(me)).resolves.toStrictEqual(before);
      await expect(appAudit(me)).resolves.toStrictEqual([]);
    });
  });
});
