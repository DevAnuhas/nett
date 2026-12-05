/**
 * The journeys' teardown removes a test user's stored files before deleting the user. Auth's admin
 * DELETE leaves Storage alone, so production runs used to leave every upload behind, and the daily
 * clean-up refuses to remove folders while most of them look gone (D-119). Storage and Auth are a
 * fake `fetch` here: the order of calls and the exact paths are what is checked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteUser } from '../../../../e2e/support/admin.ts';

const BASE = 'http://stack.test';
const LIST = `${BASE}/storage/v1/object/list/originals`;
const OBJECTS = `${BASE}/storage/v1/object/originals`;

interface Call {
  method: string;
  url: string;
  body: unknown;
  /** The request's cancellation, or null when it was sent without one. */
  signal: AbortSignal | null;
}

interface FakeOptions {
  /** Entries per listed prefix: a file has an id, a folder has none. */
  folders: Record<string, { name: string; id: string | null }[]>;
  storageStatus?: number;
  authStatus?: number;
  authBody?: string;
}

function prop(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined;
}

function parsed(init: RequestInit | undefined): unknown {
  return typeof init?.body === 'string' ? JSON.parse(init.body) : null;
}

function answer(options: FakeOptions, call: Call): Response {
  const storageStatus = options.storageStatus ?? 200;
  if (call.url === LIST) {
    if (storageStatus !== 200) return new Response('unavailable', { status: storageStatus });
    const prefix = prop(call.body, 'prefix');
    const entries = typeof prefix === 'string' ? (options.folders[prefix] ?? []) : [];
    return Response.json(
      entries.map((e) => ({ name: e.name, id: e.id, created_at: '2026-12-01T00:00:00Z' })),
    );
  }
  if (call.url === OBJECTS && call.method === 'DELETE') {
    const prefixes = prop(call.body, 'prefixes');
    return Response.json(Array.isArray(prefixes) ? prefixes.map((name: unknown) => ({ name })) : []);
  }
  if (call.url.startsWith(`${BASE}/auth/v1/admin/users/`) && call.method === 'DELETE') {
    return new Response(options.authBody ?? '{}', { status: options.authStatus ?? 200 });
  }
  return new Response('unexpected call', { status: 500 });
}

/** Stubs `fetch` and returns the calls it receives, in order. */
function fakeStack(options: FakeOptions): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    const url = input instanceof URL ? input.href : input;
    const call = { method: init?.method ?? 'GET', url, body: parsed(init), signal: init?.signal ?? null };
    calls.push(call);
    return answer(options, call);
  });
  return calls;
}

function kinds(calls: Call[]): string[] {
  return calls.map((c) => {
    if (c.url === LIST) return 'list';
    if (c.url === OBJECTS) return 'remove files';
    return `${c.method} auth user`;
  });
}

function aUser(): { id: string; email: string } {
  const id = crypto.randomUUID();
  return { id, email: `e2e-teardown-${id.slice(0, 8)}@nett.test` };
}

describe('deleteUser (the journeys teardown)', () => {
  beforeEach(() => {
    vi.stubEnv('E2E_SUPABASE_URL', BASE);
    vi.stubEnv('E2E_SUPABASE_SECRET_KEY', 'sb_secret_synthetic');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('removes every stored file under the user’s folder, by exact path, before deleting the user', async () => {
    const user = aUser();
    const calls = fakeStack({
      folders: {
        [`${user.id}/`]: [
          { name: 'statement.csv', id: crypto.randomUUID() },
          { name: 'receipts', id: null },
        ],
        [`${user.id}/receipts/`]: [{ name: 'photo.jpg', id: crypto.randomUUID() }],
      },
    });
    await deleteUser(user);
    expect(kinds(calls)).toStrictEqual(['list', 'list', 'remove files', 'DELETE auth user']);
    const removed = prop(calls.find((c) => c.url === OBJECTS)?.body, 'prefixes');
    expect(removed).toStrictEqual([`${user.id}/statement.csv`, `${user.id}/receipts/photo.jpg`]);
    expect(calls.at(-1)?.url).toBe(`${BASE}/auth/v1/admin/users/${user.id}`);
  });

  it('still deletes the user when removing its files fails, then says so', async () => {
    const user = aUser();
    const calls = fakeStack({ folders: {}, storageStatus: 503 });
    const failure: unknown = await deleteUser(user)
      .then(() => null)
      .catch((error: unknown) => error);
    expect(kinds(calls)).toStrictEqual(['list', 'DELETE auth user']);
    expect(failure).toBeInstanceOf(Error);
    expect(String(prop(failure, 'message'))).toContain(user.id);
  });

  // Playwright gives a test's teardown the test timeout (120 s), and Node's fetch waits up to 300 s
  // for an answer's headers. A Storage that takes the request and never answers would end the
  // teardown before the Auth delete, leaving the whole test user, rows and all, in production.
  it('gives every Storage request a deadline, so a silent Storage cannot keep the user from being deleted', async () => {
    const user = aUser();
    const calls = fakeStack({
      folders: { [`${user.id}/`]: [{ name: 'statement.csv', id: crypto.randomUUID() }] },
    });
    await deleteUser(user);
    const storage = calls.filter((c) => c.url.startsWith(`${BASE}/storage/`));
    expect(kinds(storage)).toStrictEqual(['list', 'remove files']);
    expect(storage.map((c) => c.signal instanceof AbortSignal)).toStrictEqual([true, true]);
  });

  it('counts a user the journey already deleted through the app as done', async () => {
    const user = aUser();
    const calls = fakeStack({ folders: {}, authStatus: 404, authBody: '{"error_code":"user_not_found"}' });
    await expect(deleteUser(user)).resolves.toBeUndefined();
    expect(kinds(calls)).toStrictEqual(['list', 'DELETE auth user']);
  });

  it('throws when Auth refuses for any other reason', async () => {
    const user = aUser();
    fakeStack({ folders: {}, authStatus: 500, authBody: 'boom' });
    await expect(deleteUser(user)).rejects.toThrow(`admin /users/${user.id}: 500`);
  });
});
