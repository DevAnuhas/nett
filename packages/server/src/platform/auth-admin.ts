/**
 * The few Supabase Auth Admin API calls Nett needs (secret key, server side only): the demo
 * workspace's sign-in and nightly reset, and deleting an account (account-deletion.ts). Plain fetch
 * against the GoTrue REST API, so it runs in Node, Deno and the web app alike; the fetch is
 * injectable for tests.
 */
import { isUuid } from './validate.ts';
import { randomBase62 } from './tokens.ts';

export interface AuthAdminConfig {
  url: string;
  secretKey: string;
}

/** A one-time sign-in minted for a user (no email is sent). */
export interface MintedSignIn {
  userId: string;
  /** Hash of the one-time token, for `auth.verifyOtp({ token_hash, type })`. */
  tokenHash: string;
  /** 'magiclink' for an existing user; 'signup' when GoTrue just created one for this email. */
  verificationType: string;
}

export interface AuthAdmin {
  /** A one-time magic-link sign-in for `email`. GoTrue creates the user if there is none. */
  mintSignIn: (email: string) => Promise<MintedSignIn>;
  /**
   * Puts an auth user back the way the seed left it: `email` (when given) confirmed, a fresh random
   * password nobody knows, not banned, demo metadata, and no MFA factors or passkeys.
   */
  resetUser: (userId: string, email: string | null) => Promise<void>;
  /**
   * Deletes the auth user for good (no soft delete). Postgres then cascades every row that
   * references it: sessions, identities, passkeys, and every `nett` table (`on delete cascade`).
   * Resolves once Auth says the user is not there: deleted now, or already gone (`user_not_found`,
   * when another deletion of the same account won the race). Throws on anything else, a lost
   * answer included: the caller then checks whether the user still exists (account-deletion.ts).
   */
  deleteUser: (userId: string, opts?: { signal?: AbortSignal }) => Promise<void>;
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * A password nobody knows, for an account that is only ever signed into with server-minted
 * links. 256 random bits; the fixed lead characters satisfy any password-strength policy.
 */
export function unguessablePassword(): string {
  return `Aa1-${randomBase62(43)}`;
}

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined;
}

function ids(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item: unknown) => field(item, 'id')).filter((id): id is string => typeof id === 'string');
}

/** The JSON body of a successful Admin API response (null when empty); throws on an error status. */
async function expectOk(res: Response, what: string): Promise<unknown> {
  if (!res.ok) throw new Error(`auth admin ${what} failed: ${res.status}`);
  const text = await res.text();
  if (text === '') return null;
  const parsed: unknown = JSON.parse(text);
  return parsed;
}

export function createAuthAdmin(config: AuthAdminConfig, fetchImpl: Fetch = fetch): AuthAdmin {
  const base = `${config.url.replace(/\/+$/u, '')}/auth/v1/admin`;
  const headers = {
    apikey: config.secretKey,
    authorization: `Bearer ${config.secretKey}`,
    'content-type': 'application/json',
  };

  async function call(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
    return fetchImpl(`${base}${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      ...(signal === undefined ? {} : { signal }),
    });
  }

  /** Deletes every item a user-scoped list returns; a 404 list means the feature is off. */
  async function deleteAll(userId: string, kind: 'factors' | 'passkeys'): Promise<void> {
    const listed = await call('GET', `/users/${userId}/${kind}`);
    if (listed.status === 404) return;
    const items = ids(await expectOk(listed, `list ${kind}`));
    await Promise.all(
      items.map(async (id) => {
        const res = await call('DELETE', `/users/${userId}/${kind}/${encodeURIComponent(id)}`);
        if (res.status !== 404) await expectOk(res, `delete ${kind}`);
      }),
    );
  }

  return {
    async mintSignIn(email) {
      const body = await expectOk(
        await call('POST', '/generate_link', { type: 'magiclink', email }),
        'generate link',
      );
      const userId = field(body, 'id');
      const tokenHash = field(body, 'hashed_token');
      const verificationType = field(body, 'verification_type');
      if (
        typeof userId !== 'string' ||
        typeof tokenHash !== 'string' ||
        typeof verificationType !== 'string'
      ) {
        throw new TypeError('auth admin generate link: unexpected response');
      }
      return { userId, tokenHash, verificationType };
    },

    async resetUser(userId, email) {
      if (!isUuid(userId)) throw new RangeError('resetUser: invalid user id');
      await expectOk(
        await call('PUT', `/users/${userId}`, {
          ...(email === null ? {} : { email, email_confirm: true }),
          password: unguessablePassword(),
          ban_duration: 'none',
          user_metadata: { demo: true },
        }),
        'update user',
      );
      await deleteAll(userId, 'factors');
      await deleteAll(userId, 'passkeys');
    },

    async deleteUser(userId, opts = {}) {
      if (!isUuid(userId)) throw new RangeError('deleteUser: invalid user id');
      const res = await call('DELETE', `/users/${userId}`, { should_soft_delete: false }, opts.signal);
      // Only Auth's own "no such user" means it is gone. Any other 404 (a wrong URL, a proxy) is a
      // failure: taking it as gone would report an account deleted that still exists.
      if (res.status === 404) {
        const body: unknown = await res.json().catch(() => null);
        if (field(body, 'error_code') === 'user_not_found') return;
        throw new Error('auth admin delete user failed: 404');
      }
      await expectOk(res, 'delete user');
    },
  };
}
