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

/** A real one-time sign-in token (what the magic-link email would carry), minted without sending email. */
export async function magicLinkTokenHash(user: E2eUser): Promise<string> {
  const body = await admin('/generate_link', {
    method: 'POST',
    body: JSON.stringify({ type: 'magiclink', email: user.email }),
  });
  const hashed = field(field(body, 'properties') ?? body, 'hashed_token');
  if (typeof hashed !== 'string') throw new TypeError('generate_link returned no hashed_token');
  return hashed;
}
