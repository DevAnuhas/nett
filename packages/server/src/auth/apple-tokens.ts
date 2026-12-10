/**
 * Keeping a Sign in with Apple refresh token so that deleting the account can revoke it (App Store
 * 5.1.1(v); docs/sign-in-providers.md §4.1-4.2, D-186). The iPhone app's code exchange and the web's
 * callback call this on the system path once they hold a refresh token and know whose it is.
 *
 * The token is sealed with the committed public key before it reaches the database, so only the
 * Supabase functions (which hold the private keys) can ever open it. One token is kept per owner and
 * client id; a new sign-in replaces it (revoking any one of a person's tokens ends their
 * authorization for that client id).
 */
import type { Sql } from '../db.ts';
import { keepAppleToken } from '../system.ts';
import { isNettAppleClientId } from './apple.ts';
import { isSealableToken, seal } from './apple-seal.ts';
import type { SealPublicKey } from './apple-seal.ts';
import { APPLE_SEAL_PUBLIC_KEY } from './apple-seal-public.ts';

export interface AppleRefreshToken {
  ownerId: string;
  /** The client id Apple issued it to: the app's bundle id or the web's Services ID. */
  clientId: string;
  refreshToken: string;
}

export interface KeepAppleRefreshTokenOptions {
  /** When it was kept (tests inject it). Default now. */
  now?: Date;
  /** The key to seal with. Default the committed one (apple-seal-public.ts); tests pass their own. */
  sealKey?: SealPublicKey;
}

/**
 * Seals the refresh token for its owner and client id and keeps it, replacing the one kept before.
 * RangeError for a client id Nett does not sign in with, or a token that is not one (nothing is
 * written then); the database refuses an owner that does not exist (23503).
 */
export async function keepAppleRefreshToken(
  sql: Sql,
  token: AppleRefreshToken,
  opts: KeepAppleRefreshTokenOptions = {},
): Promise<void> {
  if (!isNettAppleClientId(token.clientId)) throw new RangeError('apple: not a client id Nett signs in with');
  if (!isSealableToken(token.refreshToken)) throw new RangeError('apple: the refresh token is not one');
  const key = opts.sealKey ?? APPLE_SEAL_PUBLIC_KEY;
  const context = { ownerId: token.ownerId, clientId: token.clientId };
  const envelope = await seal(token.refreshToken, context, key.jwk, key.kid);
  await keepAppleToken(sql, { ...context, envelope }, opts.now ?? new Date());
}
