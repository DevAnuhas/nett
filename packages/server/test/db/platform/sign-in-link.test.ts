/**
 * Whose account an email link's token hash signs into, read without using the token up
 * (nett.sign_in_link_email, for /auth/confirm's "Continue as o•••@…"). GoTrue keeps the hash of a
 * pending magic link in auth.users.recovery_token and of a sign-up confirmation in
 * confirmation_token, '' when there is none: an empty or malformed hash must match nobody.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { emailForSignInLink } from '../../../src/system.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';

/** A token hash shaped like GoTrue's: sha224, 56 lowercase hex characters. */
function tokenHash(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(28)), (b) => b.toString(16).padStart(2, '0')).join(
    '',
  );
}

/** The SQLSTATE a signed-in user gets for `query` ('ok' when it ran). */
async function asUserCode(user: TestUser, query: string): Promise<string> {
  try {
    await asUser(user, async (ctx) => ctx.tx.unsafe(query));
    return 'ok';
  } catch (error) {
    const code: unknown = typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : null;
    return typeof code === 'string' ? code : 'unknown';
  }
}

/** The SQL function itself, as the server role, past the TypeScript shape check. */
async function inSql(hash: string): Promise<string | null> {
  return testSql().begin(async (tx) => {
    await tx.unsafe('set local role service_role');
    const rows = await tx<{ email: string | null }[]>`select nett.sign_in_link_email(${hash}) as email`;
    return rows[0]?.email ?? null;
  });
}

describe('sign-in link email (nett.sign_in_link_email)', () => {
  let magic: TestUser;
  let signup: TestUser;
  let none: TestUser;
  let pkce: TestUser;
  const hashes = { magic: '', signup: '', pkce: '' };

  beforeAll(async () => {
    [magic, signup, none, pkce] = await Promise.all([
      createTestUser('link-magic'),
      createTestUser('link-signup'),
      createTestUser('link-none'),
      createTestUser('link-pkce'),
    ]);
    hashes.magic = tokenHash();
    hashes.signup = tokenHash();
    hashes.pkce = `pkce_${tokenHash()}`;
    const sql = testSql();
    await sql`update auth.users set recovery_token = ${hashes.magic}, confirmation_token = '' where id = ${magic.userId}`;
    await sql`update auth.users set confirmation_token = ${hashes.signup}, recovery_token = '' where id = ${signup.userId}`;
    await sql`update auth.users set recovery_token = '', confirmation_token = '' where id = ${none.userId}`;
    await sql`update auth.users set recovery_token = ${hashes.pkce} where id = ${pkce.userId}`;
  });

  afterAll(async () => {
    await deleteTestUsers(magic, signup, none, pkce);
  });

  it('names the account of a pending magic link, sign-up confirmation or PKCE link', async () => {
    await expect(
      Promise.all([
        emailForSignInLink(testSql(), hashes.magic),
        emailForSignInLink(testSql(), hashes.signup),
        emailForSignInLink(testSql(), hashes.pkce),
      ]),
    ).resolves.toStrictEqual([magic.email, signup.email, pkce.email]);
  });

  it.each([
    ['an empty hash (every account without a pending link stores one)', ''],
    ['an unknown hash', 'f'.repeat(56)],
    ['upper case', 'F'.repeat(56)],
    ['a hash too short', 'a'.repeat(55)],
    ['a LIKE pattern', `${'a'.repeat(55)}%`],
    ['a regex', '.*'],
  ])('matches nobody for %s', async (_label, hash) => {
    await expect(emailForSignInLink(testSql(), hash)).resolves.toBeNull();
  });

  it.each([
    ['an empty hash', ''],
    ['a LIKE pattern', '%'],
    ['a hash with a line break', `${'a'.repeat(56)}\n`],
  ])('matches nobody for %s in SQL too, past the TypeScript check', async (_label, hash) => {
    await expect(inSql(hash)).resolves.toBeNull();
  });

  it('runs for the server roles (nett_app, service_role), and never for a signed-in user', async () => {
    await expect(
      Promise.all([
        inSql(hashes.magic),
        asUserCode(magic, `select nett.sign_in_link_email('${hashes.magic}')`),
      ]),
    ).resolves.toStrictEqual([magic.email, '42501']);
  });
});
