/**
 * A kept Sign in with Apple refresh token for an owner, sealed with the committed public key and
 * written on the system path the way the server keeps one (docs/sign-in-providers.md §4), for suites
 * that need a row in every owner table. The token is synthetic; nothing here can open it.
 */
import { seal } from '../../src/auth/apple-seal.ts';
import { APPLE_SEAL_PUBLIC_KEY } from '../../src/auth/apple-seal-public.ts';
import { keepAppleToken } from '../../src/system.ts';
import { testSql } from '../db/helpers.ts';

export async function seedAppleToken(ownerId: string): Promise<void> {
  const clientId = 'com.nettsavings.app';
  const envelope = await seal(
    `synthetic-refresh-${crypto.randomUUID()}`,
    { ownerId, clientId },
    APPLE_SEAL_PUBLIC_KEY.jwk,
    APPLE_SEAL_PUBLIC_KEY.kid,
  );
  await keepAppleToken(testSql(), { ownerId, clientId, envelope }, new Date());
}
