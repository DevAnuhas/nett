/**
 * Review probe (security/money review): the dispatcher POSTs to every subscription endpoint of an
 * owner (server-side, inside an open DB transaction, 10 s timeout each). savePushSubscription
 * accepts any https URL and any number of them, including for the shared demo workspace, so a
 * signed-in visitor can point the server at arbitrary hosts and multiply each notification.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { savePushSubscription } from '../../../src/access.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';

const KEY = 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM';
const AUTH = 'tBHItJI5svbpez7KI4CCXg';

describe('review: push subscription endpoints', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  it('refuses endpoints that are not a known push service, and caps subscriptions per user', async () => {
    const user = await createTestUser('rev-push');
    users.push(user);
    await testSql()`update nett.profiles set is_demo = true where owner_id = ${user.userId}`;
    const accepted: string[] = [];
    for (let i = 0; i < 25; i += 1) {
      const endpoint = `https://internal-service.example/hook/${i}`;
      try {
        // oxlint-disable-next-line no-await-in-loop -- one subscription at a time, like a browser
        await asUser(user, async (ctx) => savePushSubscription(ctx, { endpoint, p256dh: KEY, auth: AUTH }));
        accepted.push(endpoint);
      } catch {
        // refused: what we want
      }
    }
    expect(accepted.length).toBeLessThanOrEqual(10);
    expect(accepted.filter((e) => new URL(e).host === 'internal-service.example')).toStrictEqual([]);
  });
});
