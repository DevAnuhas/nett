/** Test users through the Supabase Auth Admin API. Each journey creates and deletes its own. */
import { listOwnerObjects, removeOwnerPaths } from '../../packages/server/src/platform/demo-storage.ts';
import { e2eEnv } from './env.ts';

export interface E2eUser {
  id: string;
  email: string;
}

/**
 * How long each teardown step may take: removing a user's files, then deleting the user. Playwright
 * gives a test's teardown the test timeout (120 s), and Node's fetch can wait 300 s for an answer, so
 * without a deadline a silent Storage would end the teardown before the user is deleted.
 */
const TEARDOWN_STEP_MS = 30_000;

async function admin(path: string, init: RequestInit): Promise<unknown> {
  const headers = new Headers(init.headers);
  headers.set('apikey', e2eEnv.secretKey);
  headers.set('authorization', `Bearer ${e2eEnv.secretKey}`);
  headers.set('content-type', 'application/json');
  const res = await fetch(`${e2eEnv.supabaseUrl}/auth/v1/admin${path}`, { ...init, headers });
  if (!res.ok) throw new Error(`admin ${path}: ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}

function field(obj: unknown, key: string): unknown {
  return typeof obj === 'object' && obj !== null ? Reflect.get(obj, key) : undefined;
}

export async function createUser(label: string): Promise<E2eUser> {
  const email = `e2e-${label}-${crypto.randomUUID().slice(0, 8)}@nett.test`;
  const body = await admin('/users', {
    method: 'POST',
    body: JSON.stringify({ email, email_confirm: true }),
    // Bounded, so the teardown's wait for a creation in flight is bounded (userTracker).
    signal: AbortSignal.timeout(TEARDOWN_STEP_MS),
  });
  const id = field(body, 'id');
  if (typeof id !== 'string') throw new TypeError('admin createUser returned no id');
  return { id, email };
}

/**
 * Whether Auth still knows the user, by its own lookup: 'gone' only for its 404 `user_not_found`, so
 * a wrong URL or an outage never reads as gone.
 */
export async function authUserState(user: E2eUser): Promise<'present' | 'gone'> {
  const res = await fetch(`${e2eEnv.supabaseUrl}/auth/v1/admin/users/${user.id}`, {
    headers: { apikey: e2eEnv.secretKey, authorization: `Bearer ${e2eEnv.secretKey}` },
  });
  if (res.ok) return 'present';
  const body = await res.text();
  if (res.status === 404 && body.includes('user_not_found')) return 'gone';
  throw new Error(`admin /users/${user.id}: ${res.status} ${body}`);
}

/** Supabase Auth's audit log, newest first (GoTrue `GET /admin/audit`; `query` is `author:<email>` and the like). */
async function authAudit(params: Record<string, string>): Promise<unknown[]> {
  const body = await admin(`/audit?${new URLSearchParams(params).toString()}`, { method: 'GET' });
  return Array.isArray(body) ? body.map((entry: unknown) => entry) : [];
}

/**
 * Auth's audit entries that still name the user: their own events (by address), and any of the
 * newest entries that carry their id or address anywhere (an Admin API event about them, such as
 * `user_deleted`). Deleting the account purges them all (D-107).
 */
export async function authAuditNaming(user: E2eUser): Promise<number> {
  const own = await authAudit({ query: `author:${user.email}`, per_page: '100' });
  const newest = await authAudit({ per_page: '200' });
  const naming = newest.filter((entry) => {
    const text = JSON.stringify(entry).toLowerCase();
    return text.includes(user.id) || text.includes(user.email.toLowerCase());
  });
  return new Set([...own, ...naming].map((entry) => JSON.stringify(field(entry, 'id')))).size;
}

/** The message of each failure, for one line that names them all. */
function messages(failures: readonly unknown[]): string {
  return failures.map((f) => (f instanceof Error ? f.message : 'an unknown failure')).join('; ');
}

/**
 * Deletes the user's stored files, then the user. Auth's admin DELETE leaves Storage alone, so every
 * run against production used to leave its users' uploads behind in `originals`. The daily clean-up
 * refuses to remove folders while most of them look gone (D-119), so they piled up for good.
 * The user is deleted even when removing its files fails or runs out of time, and that failure is
 * thrown afterwards (both, when Auth fails too): a leak fails the journey instead of piling up
 * quietly. One the journey already deleted through the app (J26) counts as done: its files went with
 * it, and Auth answers 404 `user_not_found`.
 */
export async function deleteUser(user: E2eUser): Promise<void> {
  const failures: Error[] = [];
  try {
    await removeUserFiles(user);
  } catch (error) {
    failures.push(new Error(`removing ${user.id}'s stored files failed`, { cause: error }));
  }
  try {
    await deleteAuthUser(user);
  } catch (error) {
    failures.push(error instanceof Error ? error : new Error(`deleting ${user.id} failed`, { cause: error }));
  }
  const [only, ...more] = failures;
  if (only === undefined) return;
  if (more.length === 0) throw only;
  throw new AggregateError(failures, `deleting ${user.id} failed twice: ${messages(failures)}`);
}

/**
 * The users one test makes, deleted when it ends. A user still being created when the test ends (it
 * ran out of time mid-way) is awaited first, then deleted with the rest: a creation in flight is
 * never missed. Each creation has the teardown's deadline, so the wait is bounded.
 */
export function userTracker(): {
  make: (label: string) => Promise<E2eUser>;
  deleteAll: () => Promise<void>;
} {
  const creations: Promise<E2eUser>[] = [];
  return {
    make: async (label) => {
      const creating = createUser(label);
      creations.push(creating);
      return creating;
    },
    deleteAll: async () => {
      const settled = await Promise.allSettled(creations);
      await deleteUsers(settled.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : [])));
    },
  };
}

/**
 * Deletes every user, each whatever happens to the others, and then names every one that failed.
 * `Promise.all` would give up at the first failure, and the worker could stop before the rest were
 * deleted.
 */
export async function deleteUsers(users: readonly E2eUser[]): Promise<void> {
  const results = await Promise.allSettled(users.map(async (user) => deleteUser(user)));
  const failures = results.flatMap((r): unknown[] => {
    if (r.status === 'fulfilled') return [];
    const reason: unknown = r.reason;
    return [reason];
  });
  if (failures.length > 0) {
    throw new AggregateError(failures, `test users not deleted cleanly: ${messages(failures)}`);
  }
}

/**
 * Removes every file under the user's folder, by exact path. `removeOwnerPaths` refuses a path
 * outside `<userId>/` (or with an empty, `.` or `..` segment) before any delete is sent.
 */
async function removeUserFiles(user: E2eUser): Promise<void> {
  const config = { url: e2eEnv.supabaseUrl, secretKey: e2eEnv.secretKey };
  const signal = AbortSignal.timeout(TEARDOWN_STEP_MS);
  const objects = await listOwnerObjects(config, user.id, { signal });
  await removeOwnerPaths(
    config,
    user.id,
    objects.map((o) => o.path),
    { signal },
  );
}

async function deleteAuthUser(user: E2eUser): Promise<void> {
  const headers = {
    apikey: e2eEnv.secretKey,
    authorization: `Bearer ${e2eEnv.secretKey}`,
    'content-type': 'application/json',
  };
  let res: Response;
  try {
    res = await fetch(`${e2eEnv.supabaseUrl}/auth/v1/admin/users/${user.id}`, {
      method: 'DELETE',
      headers,
      signal: AbortSignal.timeout(TEARDOWN_STEP_MS),
    });
  } catch (error) {
    // Out of time or no connection: say which user may still be there.
    throw new Error(`admin /users/${user.id}: no answer`, { cause: error });
  }
  if (res.ok) return;
  const body = await res.text();
  if (res.status === 404 && body.includes('user_not_found')) return;
  throw new Error(`admin /users/${user.id}: ${res.status} ${body}`);
}

/**
 * Mints a real sign-in for the user without sending any email (no mailer quota used, no inbox
 * needed): what the sign-in email would carry. Each call replaces the user's previous token.
 */
async function generateMagicLink(user: E2eUser): Promise<unknown> {
  const body = await admin('/generate_link', {
    method: 'POST',
    body: JSON.stringify({ type: 'magiclink', email: user.email }),
  });
  return field(body, 'properties') ?? body;
}

/**
 * The link a sign-in email carries (Supabase's /verify, `action_link`), landing on `redirectTo`. No
 * email is sent. Minted by the Admin API, so no browser holds a PKCE verifier: like the link opened
 * from a mail app, a different browser or another device.
 */
export async function emailActionLink(user: E2eUser, redirectTo: string): Promise<string> {
  const body = await admin('/generate_link', {
    method: 'POST',
    body: JSON.stringify({ type: 'magiclink', email: user.email, redirect_to: redirectTo }),
  });
  const link = field(field(body, 'properties') ?? body, 'action_link');
  if (typeof link !== 'string') throw new TypeError('generate_link returned no action_link');
  return link;
}

/** A real one-time sign-in token's hash (what a custom email template would carry). */
export async function magicLinkTokenHash(user: E2eUser): Promise<string> {
  const hashed = field(await generateMagicLink(user), 'hashed_token');
  if (typeof hashed !== 'string') throw new TypeError('generate_link returned no hashed_token');
  return hashed;
}

/** The 6-digit code the sign-in email would show (verifies with verifyOtp type 'email'). */
export async function emailCode(user: E2eUser): Promise<string> {
  const code = field(await generateMagicLink(user), 'email_otp');
  if (typeof code !== 'string' || !/^\d{6}$/u.test(code)) {
    throw new TypeError('generate_link returned no 6-digit email_otp');
  }
  return code;
}

/** The session an email link's /verify redirect carries in its URL fragment (D-046 as amended). */
export interface LinkTokens {
  accessToken: string;
  refreshToken: string;
}

/** The tokens in a /verify redirect's Location header (throws when it carried none). */
export function linkTokensIn(location: string | undefined): LinkTokens {
  const fragment = new URLSearchParams(new URL(location ?? 'about:blank').hash.slice(1));
  const accessToken = fragment.get('access_token');
  const refreshToken = fragment.get('refresh_token');
  if (accessToken === null || refreshToken === null) throw new TypeError('/verify carried no session');
  return { accessToken, refreshToken };
}

/**
 * Whether anyone holding these tokens (from a URL, the browser's history or a scanner's log) can
 * still use them: Auth still answers for the access token, or still exchanges the refresh token.
 */
export async function linkSessionUsable(tokens: LinkTokens): Promise<{ user: boolean; refresh: boolean }> {
  const auth = `${e2eEnv.supabaseUrl}/auth/v1`;
  const user = await fetch(`${auth}/user`, {
    headers: { apikey: e2eEnv.secretKey, authorization: `Bearer ${tokens.accessToken}` },
  });
  const refresh = await fetch(`${auth}/token?grant_type=refresh_token`, {
    method: 'POST',
    headers: { apikey: e2eEnv.secretKey, 'content-type': 'application/json' },
    body: JSON.stringify({ refresh_token: tokens.refreshToken }),
  });
  return { user: user.ok, refresh: refresh.ok };
}

/**
 * A session for `user` that no email link made (a password sign-in, the password set through the
 * Admin API): what someone would put in a link to sign another browser into their own account.
 */
export async function passwordSession(user: E2eUser): Promise<LinkTokens> {
  const password = `Aa1-${crypto.randomUUID()}`;
  await admin(`/users/${user.id}`, { method: 'PUT', body: JSON.stringify({ password }) });
  const res = await fetch(`${e2eEnv.supabaseUrl}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: e2eEnv.secretKey, 'content-type': 'application/json' },
    body: JSON.stringify({ email: user.email, password }),
  });
  if (!res.ok) throw new Error(`password sign-in: ${res.status}`);
  const body: unknown = await res.json();
  const accessToken = field(body, 'access_token');
  const refreshToken = field(body, 'refresh_token');
  if (typeof accessToken !== 'string' || typeof refreshToken !== 'string') {
    throw new TypeError('password sign-in returned no session');
  }
  return { accessToken, refreshToken };
}

/** Whether Auth still verifies this one-time token hash, i.e. nothing has used it up (it is used now). */
export async function tokenHashVerifies(tokenHash: string): Promise<boolean> {
  const res = await fetch(`${e2eEnv.supabaseUrl}/auth/v1/verify`, {
    method: 'POST',
    headers: { apikey: e2eEnv.secretKey, 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'magiclink', token_hash: tokenHash }),
  });
  return res.ok;
}
