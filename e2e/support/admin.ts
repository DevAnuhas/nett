/** Test users through the Supabase Auth Admin API. Each journey creates and deletes its own. */
import { e2eEnv } from './env.ts';

export interface E2eUser {
  id: string;
  email: string;
}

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
  });
  const id = field(body, 'id');
  if (typeof id !== 'string') throw new TypeError('admin createUser returned no id');
  return { id, email };
}

export async function deleteUser(user: E2eUser): Promise<void> {
  await admin(`/users/${user.id}`, { method: 'DELETE' });
}

/** Deletes every user with exactly this address (one a sign-up through the UI made). */
export async function deleteUsersByEmail(email: string): Promise<void> {
  const body = await admin(`/users?filter=${encodeURIComponent(email)}&per_page=50`, { method: 'GET' });
  const users = field(body, 'users');
  const found = Array.isArray(users) ? users : [];
  const ids = found.flatMap((u: unknown) => {
    const id = field(u, 'id');
    return field(u, 'email') === email && typeof id === 'string' ? [id] : [];
  });
  await Promise.all(ids.map(async (id) => admin(`/users/${id}`, { method: 'DELETE' })));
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
