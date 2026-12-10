/**
 * Keeping a Sign in with Apple refresh token (auth/apple-tokens.ts, docs/sign-in-providers.md
 * §4.1-4.2): sealed before it reaches the database, for its owner and client id, one per client id,
 * replaced on a new sign-in. Every key here is made for the test and every token is synthetic.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { SealError, open } from '../../../src/auth/apple-seal.ts';
import { APPLE_SEAL_PUBLIC_KEY } from '../../../src/auth/apple-seal-public.ts';
import { keepAppleRefreshToken } from '../../../src/auth/apple-tokens.ts';
import { createTestUser, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { codeOf } from '../platform/outcomes.ts';
import { APP, WEB, cleanUp, refreshToken, testSealKey, tokensOf } from './kit.ts';

const NOW = new Date('2026-12-10T06:00:00.000Z');

describe('keepAppleRefreshToken', () => {
  const users: TestUser[] = [];

  async function person(label: string): Promise<TestUser> {
    const user = await createTestUser(label);
    users.push(user);
    return user;
  }

  afterAll(async () => {
    await cleanUp(users);
  });

  it('keeps the token sealed, opening only for its owner and client id', async () => {
    const user = await person('apple-keep-sealed');
    const key = await testSealKey();
    const token = refreshToken();
    await keepAppleRefreshToken(
      testSql(),
      { ownerId: user.userId, clientId: APP, refreshToken: token },
      { now: NOW, sealKey: key.publicKey },
    );
    const [row] = await tokensOf(user);
    expect({
      client: row?.client_id,
      at: row?.created_at,
      plain: row?.envelope.includes(token),
    }).toStrictEqual({
      client: APP,
      at: NOW,
      plain: false,
    });
    const envelope = String(row?.envelope);
    await expect(open(envelope, { ownerId: user.userId, clientId: APP }, key.privateKeys)).resolves.toBe(
      token,
    );
    await expect(
      open(envelope, { ownerId: user.userId, clientId: WEB }, key.privateKeys),
    ).rejects.toBeInstanceOf(SealError);
  });

  it('keeps one per client id and replaces it on a new sign-in', async () => {
    const user = await person('apple-keep-replace');
    const key = await testSealKey();
    const [first, second, web] = [refreshToken(), refreshToken(), refreshToken()];
    const keep = async (clientId: string, token: string, now: Date): Promise<void> =>
      keepAppleRefreshToken(
        testSql(),
        { ownerId: user.userId, clientId, refreshToken: token },
        { now, sealKey: key.publicKey },
      );
    await keep(APP, first, NOW);
    await keep(WEB, web, NOW);
    await keep(APP, second, new Date(NOW.getTime() + 60_000));
    const rows = await tokensOf(user);
    const opened = await Promise.all(
      rows.map(async (r) =>
        open(r.envelope, { ownerId: user.userId, clientId: r.client_id }, key.privateKeys),
      ),
    );
    expect(rows.map((r) => r.client_id)).toStrictEqual([APP, WEB]);
    expect(opened).toStrictEqual([second, web]);
  });

  it('seals with the committed key by default', async () => {
    const user = await person('apple-keep-default');
    await keepAppleRefreshToken(testSql(), {
      ownerId: user.userId,
      clientId: WEB,
      refreshToken: refreshToken(),
    });
    const [row] = await tokensOf(user);
    expect(row?.envelope.startsWith(`v1.${APPLE_SEAL_PUBLIC_KEY.kid}.`)).toBe(true);
  });

  it('refuses a client id Nett does not sign in with and a token that is not one, writing nothing', async () => {
    const user = await person('apple-keep-refuse');
    const key = await testSealKey();
    const attempts = [
      { clientId: 'com.example.other', token: refreshToken() },
      { clientId: APP, token: '' },
      { clientId: APP, token: 'has space' },
    ];
    const results = await Promise.all(
      attempts.map(async (a) =>
        keepAppleRefreshToken(
          testSql(),
          { ownerId: user.userId, clientId: a.clientId, refreshToken: a.token },
          { sealKey: key.publicKey },
        ).catch(codeOf),
      ),
    );
    expect(results).toStrictEqual(['RangeError', 'RangeError', 'RangeError']);
    await expect(tokensOf(user)).resolves.toStrictEqual([]);
  });

  it('refuses an owner that does not exist', async () => {
    const key = await testSealKey();
    const outcome = await keepAppleRefreshToken(
      testSql(),
      { ownerId: crypto.randomUUID(), clientId: APP, refreshToken: refreshToken() },
      { sealKey: key.publicKey },
    ).catch(codeOf);
    expect(outcome).toBe('23503');
  });
});
