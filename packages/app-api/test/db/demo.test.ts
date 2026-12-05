/**
 * "Explore the demo" against the database (docs/ios/API.md "Demo"): the demo account's one-time
 * token goes to a caller nobody signed in, audited as the app's; a demo email that names a real
 * account gets nothing, and the attempt is audited on that account. The answers that come before
 * the database are in test/unit/demo.test.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from '@nett/server/db.ts';
import { DEMO_UNAVAILABLE_MESSAGE } from '@nett/core/demo-words.ts';
import { createTestUser, deleteTestUsers, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { createAppApiHandler } from '../../src/handler.ts';
import { jwtKit } from '../unit/jwt-kit.ts';
import { appApi, auditRows, buildRequest, demoMinting, readReply } from './kit.ts';
import type { Api, Reply } from './kit.ts';

const DEMO_EMAIL = 'demo@example.test';

function mintingFor(userId: string) {
  return demoMinting(userId, `synthetic-hash-${userId}`);
}

/** POST /v1/demo/session with no token, as the app sends it from the sign-in screen. */
async function enterDemo(api: Api): Promise<Reply> {
  return readReply(await api.handler(buildRequest(null, 'POST', '/v1/demo/session')));
}

describe('the demo session route', () => {
  let demo: TestUser;
  /** A second demo account, so the own-pool test's audit row is never counted by another test. */
  let pooledDemo: TestUser;
  let real: TestUser;

  beforeAll(async () => {
    [demo, pooledDemo, real] = await Promise.all([
      createTestUser('app-demo'),
      createTestUser('app-demo-pool'),
      createTestUser('app-demo-real'),
    ]);
    await testSql()`update nett.profiles set is_demo = true where owner_id in (${demo.userId}, ${pooledDemo.userId})`;
  });

  afterAll(async () => {
    await deleteTestUsers(demo, pooledDemo, real);
  });

  it("hands the demo account's one-time token to a caller nobody signed in, audited as the app's", async () => {
    const minting = mintingFor(demo.userId);
    const api = await appApi({ demo: { email: DEMO_EMAIL, authAdmin: minting.authAdmin, sql: testSql() } });
    const reply = await enterDemo(api);
    expect(reply.status).toBe(200);
    expect(reply.headers.get('cache-control')).toBe('no-store');
    expect(reply.body).toStrictEqual({ tokenHash: `synthetic-hash-${demo.userId}`, type: 'magiclink' });
    expect(minting.asked).toStrictEqual([DEMO_EMAIL]);
    await expect(
      auditRows(demo, (row) => [row.action, row.outcome, row.actor_type, row.actor_label]),
    ).resolves.toStrictEqual([['app.demo_sign_in', 'ok', 'web', 'Nett for iPhone']]);
  });

  it("runs on its own pool: with the handler's pool unreachable, the demo still signs in", async () => {
    const jwt = await jwtKit();
    const minting = mintingFor(pooledDemo.userId);
    const handler = createAppApiHandler({
      sql: createDb('postgresql://nobody:nothing@127.0.0.1:1/none', { max: 1 }),
      auth: jwt.auth,
      demo: { email: DEMO_EMAIL, authAdmin: minting.authAdmin, sql: testSql() },
    });
    const reply = await readReply(await handler(buildRequest(null, 'POST', '/v1/demo/session')));
    expect(reply.status).toBe(200);
    expect(reply.body).toStrictEqual({ tokenHash: `synthetic-hash-${pooledDemo.userId}`, type: 'magiclink' });
  });

  it("gives a demo email that names a real account nothing: 409 in the web's words, the attempt audited", async () => {
    const minting = mintingFor(real.userId);
    const api = await appApi({ demo: { email: DEMO_EMAIL, authAdmin: minting.authAdmin, sql: testSql() } });
    const reply = await enterDemo(api);
    expect(reply.status).toBe(409);
    expect(reply.body).toStrictEqual({ error: { code: 'conflict', message: DEMO_UNAVAILABLE_MESSAGE } });
    expect(JSON.stringify(reply.body)).not.toContain('synthetic-hash');
    await expect(auditRows(real, (row) => [row.action, row.outcome])).resolves.toStrictEqual([
      ['app.demo_sign_in', 'denied'],
    ]);
  });
});
