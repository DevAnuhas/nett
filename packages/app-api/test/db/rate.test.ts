/**
 * The per-user rate limit in Postgres (nett.app_rate): 20 writes and 120 requests a clock minute,
 * 429 with Retry-After, reads still served while writes are refused, one audit row per window, a
 * concurrent burst that cannot slip past the limit, and a fresh minute starting over. The clock is
 * injected and frozen inside a minute.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { createTestUser, deleteTestUsers, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { appApi, appAudit, errorCode } from './kit.ts';
import type { Api } from './kit.ts';

/** A clock the test moves by hand. */
function handClock(start: string): { now: () => Date; set: (iso: string) => void } {
  let t = new Date(start);
  return {
    now: () => t,
    set: (iso) => {
      t = new Date(iso);
    },
  };
}

async function writes(api: Api, user: TestUser, n: number): Promise<number[]> {
  const statuses: number[] = [];
  for (let i = 0; i < n; i += 1) {
    // oxlint-disable-next-line no-await-in-loop -- one write after another, as a person taps
    const reply = await api.call(user, 'PATCH', '/v1/me', { body: { digestHour: i % 24 } });
    statuses.push(reply.status);
  }
  return statuses;
}

describe('the app API rate limit', () => {
  const users: TestUser[] = [];

  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function user(label: string): Promise<TestUser> {
    const created = await createTestUser(label);
    users.push(created);
    return created;
  }

  it('refuses the 21st write of a minute with 429 and Retry-After, but still serves reads', async () => {
    const clock = handClock('2026-12-04T10:15:30.000Z');
    const api = await appApi({ now: clock.now });
    const me = await user('app-rate-writes');
    await expect(writes(api, me, 20)).resolves.toStrictEqual(Array.from({ length: 20 }, () => 200));
    const refused = await api.call(me, 'PATCH', '/v1/me', { body: { digestHour: 5 } });
    expect([refused.status, errorCode(refused), refused.headers.get('retry-after')]).toStrictEqual([
      429,
      'rate_limited',
      '30',
    ]);
    const read = await api.call(me, 'GET', '/v1/me');
    expect(read.status).toBe(200);
  });

  it('audits the first refusal of a window once, and never runs the refused write', async () => {
    const clock = handClock('2026-12-04T11:00:00.000Z');
    const api = await appApi({ now: clock.now });
    const me = await user('app-rate-audit');
    await writes(api, me, 23);
    const audit = await appAudit(me);
    const rows = audit.map((r) => `${r.action} ${r.outcome}`);
    expect(rows.filter((r) => r === 'app.update_profile ok')).toHaveLength(20);
    expect(rows.filter((r) => r.startsWith('app.rate_limited'))).toStrictEqual(['app.rate_limited denied']);
  });

  it('starts over in the next minute and prunes counters older than ten minutes', async () => {
    const clock = handClock('2026-12-04T12:00:10.000Z');
    const api = await appApi({ now: clock.now });
    const me = await user('app-rate-next');
    await writes(api, me, 21);
    clock.set('2026-12-04T12:01:00.000Z');
    await expect(writes(api, me, 1)).resolves.toStrictEqual([200]);
    clock.set('2026-12-04T12:20:00.000Z');
    await api.call(me, 'GET', '/v1/me');
    const rows = await testSql()<{ minute: Date }[]>`
      select minute from nett.app_rate where owner_id = ${me.userId} order by minute`;
    expect(rows.map((r) => r.minute.toISOString())).toStrictEqual(['2026-12-04T12:20:00.000Z']);
  });

  it('refuses the 121st request of a minute, reads included', async () => {
    const clock = handClock('2026-12-04T13:00:00.000Z');
    const api = await appApi({ now: clock.now });
    const me = await user('app-rate-reads');
    const statuses: number[] = [];
    for (let i = 0; i < 121; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- one request after another
      const reply = await api.call(me, 'GET', '/v1/institutions');
      statuses.push(reply.status);
    }
    expect(statuses.filter((s) => s === 200)).toHaveLength(120);
    expect(statuses.at(-1)).toBe(429);
  });

  it('holds under a concurrent burst: exactly 20 of 26 simultaneous writes get through', async () => {
    const clock = handClock('2026-12-04T14:00:00.000Z');
    const api = await appApi({ now: clock.now });
    const me = await user('app-rate-burst');
    const replies = await Promise.all(
      Array.from({ length: 26 }, async (_, i) =>
        api.call(me, 'PATCH', '/v1/me', { body: { digestHour: i % 24 } }),
      ),
    );
    const statuses = replies.map((r) => r.status);
    expect(statuses.filter((s) => s === 200)).toHaveLength(20);
    expect(statuses.filter((s) => s === 429)).toHaveLength(6);
  });

  it('counts each user on their own', async () => {
    const clock = handClock('2026-12-04T15:00:00.000Z');
    const api = await appApi({ now: clock.now });
    const busy = await user('app-rate-busy');
    const calm = await user('app-rate-calm');
    await writes(api, busy, 21);
    await expect(writes(api, calm, 1)).resolves.toStrictEqual([200]);
  });
});
