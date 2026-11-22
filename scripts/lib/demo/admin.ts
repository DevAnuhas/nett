/** The few Supabase Auth Admin API calls the demo seed needs (secret key, server side only). */
import { unguessablePassword } from '../../../packages/server/src/platform/auth-admin.ts';

export interface AdminConfig {
  url: string;
  secretKey: string;
}

interface AdminUser {
  id: string;
  email: string | null;
}

function headers(config: AdminConfig): Record<string, string> {
  return {
    apikey: config.secretKey,
    authorization: `Bearer ${config.secretKey}`,
    'content-type': 'application/json',
  };
}

function base(config: AdminConfig): string {
  return `${config.url.replace(/\/+$/u, '')}/auth/v1/admin/users`;
}

function asUser(value: unknown): AdminUser | null {
  if (typeof value !== 'object' || value === null) return null;
  const id: unknown = Reflect.get(value, 'id');
  const email: unknown = Reflect.get(value, 'email');
  return typeof id === 'string' ? { id, email: typeof email === 'string' ? email : null } : null;
}

export async function findUserByEmail(config: AdminConfig, email: string): Promise<AdminUser | null> {
  const wanted = email.toLowerCase();
  for (let page = 1; page <= 100; page += 1) {
    // oxlint-disable-next-line no-await-in-loop -- pages are fetched until the user is found
    const res = await fetch(`${base(config)}?page=${page}&per_page=1000`, { headers: headers(config) });
    if (!res.ok) throw new Error(`admin list users failed: ${res.status}`);
    // oxlint-disable-next-line no-await-in-loop -- see above
    const body: unknown = await res.json();
    const users: unknown = typeof body === 'object' && body !== null ? Reflect.get(body, 'users') : null;
    if (!Array.isArray(users) || users.length === 0) return null;
    const found = users.map((u: unknown) => asUser(u)).find((u) => u?.email?.toLowerCase() === wanted);
    if (found !== undefined && found !== null) return found;
  }
  return null;
}

/**
 * The user with this email, created (email confirmed, a password nobody knows) when there is none.
 * An existing user is never modified here: the caller checks it is the demo before touching it.
 */
export async function findOrCreateUser(
  config: AdminConfig,
  email: string,
): Promise<{ user: AdminUser; created: boolean }> {
  const existing = await findUserByEmail(config, email);
  if (existing !== null) return { user: existing, created: false };
  const res = await fetch(base(config), {
    method: 'POST',
    headers: headers(config),
    body: JSON.stringify({
      email,
      password: unguessablePassword(),
      email_confirm: true,
      user_metadata: { demo: true },
    }),
  });
  const user = asUser(await res.json());
  if (!res.ok || user === null) throw new Error(`admin create user failed: ${res.status}`);
  return { user, created: true };
}
