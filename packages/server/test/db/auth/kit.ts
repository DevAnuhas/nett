/**
 * Shared helpers for the Sign in with Apple DB tests. No module-level mutable state; every key is
 * made for the test and every token is synthetic.
 */
import type { SealPublicKey } from '../../../src/auth/apple-seal.ts';
import { supabaseAdminSql, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';

export const APP = 'com.nettsavings.app';
export const WEB = 'com.nettsavings.app.web';

/** A seal key pair made for one test: the public half to seal with, the private map to open with. */
export interface TestSealKey {
  publicKey: SealPublicKey;
  privateKeys: Record<string, JsonWebKey>;
}

export async function testSealKey(kid = `test-${crypto.randomUUID().slice(0, 8)}`): Promise<TestSealKey> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const privateJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  return { publicKey: { kid, jwk }, privateKeys: { [kid]: privateJwk } };
}

const BASE64URL_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/**
 * `length` random base64url characters: incompressible, like a real envelope's parts, so a test of
 * how much fits in an index is not fooled by Postgres compressing a repeated letter.
 */
export function randomBase64Url(length: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return [...bytes].map((b) => BASE64URL_LETTERS.charAt(b % 64)).join('');
}

/** A token of `length` random printable ASCII characters, the longest shape a seal accepts. */
export function randomToken(length: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return [...bytes].map((b) => String.fromCodePoint(0x21 + (b % 94))).join('');
}

/** A synthetic Apple refresh token, unique per call. */
export function refreshToken(): string {
  return `r${crypto.randomUUID().replaceAll('-', '')}.0.synthetic`;
}

export interface TokenRow {
  client_id: string;
  envelope: string;
  created_at: Date;
}

/** The owner's kept tokens, by client id. */
export async function tokensOf(user: TestUser): Promise<TokenRow[]> {
  return [
    ...(await testSql()<TokenRow[]>`
      select client_id, envelope, created_at from nett.apple_sign_in_tokens
      where owner_id = ${user.userId} order by client_id`),
  ];
}

export interface FollowupRow {
  subject: string;
  attempts: number;
  created_at: Date;
  next_attempt_at: Date;
  last_error: string | null;
  given_up_at: Date | null;
}

/** The `apple_token` follow-ups that name the owner, by subject. */
export async function followupsOf(ownerId: string): Promise<FollowupRow[]> {
  return [
    ...(await testSql()<FollowupRow[]>`
      select subject, attempts, created_at, next_attempt_at, last_error, given_up_at
      from nett.deletion_followups
      where kind = 'apple_token' and subject like ${`${ownerId} %`} order by subject`),
  ];
}

/** Removes the owners' `apple_token` follow-ups (as supabase_admin: the queue is system-only), then the users. */
export async function cleanUp(users: readonly TestUser[]): Promise<void> {
  const admin = supabaseAdminSql();
  try {
    const prefixes = users.map((u) => `${u.userId} %`);
    await admin`
      delete from nett.deletion_followups where kind = 'apple_token' and subject like any(${prefixes}::text[])`;
  } finally {
    await admin.end({ timeout: 5 });
  }
  await deleteTestUsers(...users);
}
