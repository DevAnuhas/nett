/**
 * The journeys' teardown removes a test user's stored files before deleting the user. Auth's admin
 * DELETE leaves Storage alone, so production runs used to leave every upload behind, and the daily
 * clean-up refuses to remove folders while most of them look gone (D-119). Storage and Auth are a
 * fake `fetch` here: the order of calls and the exact paths are what is checked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteUser, deleteUsers, userTracker } from '../../../../e2e/support/admin.ts';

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
  /** Only listings under this user's folder fail, with `storageStatus`; others answer. */
  storageFailsFor?: string;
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
    const prefix = prop(call.body, 'prefix');
    const failing =
      options.storageFailsFor === undefined ||
      (typeof prefix === 'string' && prefix.startsWith(`${options.storageFailsFor}/`));
    if (storageStatus !== 200 && failing) return new Response('unavailable', { status: storageStatus });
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

/** A deadline the teardown asked for, which the test fires itself. */
interface Deadline {
  ms: number;
  controller: AbortController;
}

/** Replaces `AbortSignal.timeout` with signals the test fires itself, and returns them in order. */
function controlledDeadlines(): Deadline[] {
  const deadlines: Deadline[] = [];
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms: number) => {
    const controller = new AbortController();
    deadlines.push({ ms, controller });
    return controller.signal;
  });
  return deadlines;
}

/** Fires a deadline the way `AbortSignal.timeout` does when its time is up. */
function expire(deadline: Deadline | undefined): void {
  deadline?.controller.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
}

/**
 * Stubs `fetch`: the silent side takes each request and never answers, giving up only when the
 * request's signal aborts (with the signal's reason, as fetch does). The other side answers at once:
 * an empty folder, a deleted user.
 */
function silentStack(silent: 'storage' | 'auth'): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    const url = input instanceof URL ? input.href : input;
    const call = { method: init?.method ?? 'GET', url, body: parsed(init), signal: init?.signal ?? null };
    calls.push(call);
    const side = url.startsWith(`${BASE}/storage/`) ? 'storage' : 'auth';
    if (side !== silent) return side === 'storage' ? Response.json([]) : new Response('{}');
    return hangUntilAborted(call.signal);
  });
  return calls;
}

/**
 * A request that never answers: it gives up only when its signal aborts, with the signal's reason,
 * as fetch does. Without a signal it waits for good.
 */
async function hangUntilAborted(signal: AbortSignal | null): Promise<never> {
  // oxlint-disable-next-line promise/avoid-new -- a call that never answers: no promise API offers one
  return new Promise<never>((_resolve, reject) => {
    const giveUp = (): void => {
      const why: unknown = signal?.reason;
      reject(why instanceof Error ? why : new Error('aborted'));
    };
    if (signal?.aborted === true) giveUp();
    else signal?.addEventListener('abort', giveUp, { once: true });
  });
}

/** What a promise rejects with, or null when it resolves: a teardown's failure, awaited later. */
async function failureOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
    return null;
  } catch (error) {
    return error;
  }
}

/** The names of an error and of every error in its causes, outermost first. */
function errorNames(error: unknown): string[] {
  const names: string[] = [];
  for (let e: unknown = error; e instanceof Error; e = e.cause) names.push(e.name);
  return names;
}

/**
 * Stubs `fetch` for `userTracker`: a user creation answers asynchronously (a fresh id, or a 500 for a
 * label starting "refused"), so one not awaited is still running; every folder is empty, and every
 * Auth DELETE is recorded.
 */
function creationStack(): { deletes: string[] } {
  const deletes: string[] = [];
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    const url = input instanceof URL ? input.href : input;
    if (init?.method === 'POST' && url === `${BASE}/auth/v1/admin/users`) {
      const email = prop(parsed(init), 'email');
      const refused = typeof email === 'string' && email.startsWith('e2e-refused-');
      return refused ? new Response('refused', { status: 500 }) : Response.json({ id: crypto.randomUUID() });
    }
    if (url === LIST) return Response.json([]);
    deletes.push(url);
    return new Response('{}');
  });
  return { deletes };
}

describe('deleteUser (the journeys teardown)', () => {
  beforeEach(() => {
    vi.stubEnv('E2E_SUPABASE_URL', BASE);
    vi.stubEnv('E2E_SUPABASE_SECRET_KEY', 'sb_secret_synthetic');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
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
    expect(String(prop(prop(failure, 'cause'), 'message'))).toBe('storage list failed: 503');
  });

  it('gives the Auth delete a deadline too', async () => {
    const user = aUser();
    const calls = fakeStack({ folders: {} });
    await deleteUser(user);
    const auth = calls.filter((c) => c.url.startsWith(`${BASE}/auth/`));
    expect(auth.map((c) => c.signal instanceof AbortSignal)).toStrictEqual([true]);
  });

  it('names both failures when removing the files and deleting the user both fail', async () => {
    const user = aUser();
    fakeStack({ folders: {}, storageStatus: 503, authStatus: 500, authBody: 'boom' });
    const failure: unknown = await deleteUser(user)
      .then(() => null)
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(AggregateError);
    expect(prop(failure, 'errors')).toHaveLength(2);
    expect(String(prop(failure, 'message'))).toContain(`removing ${user.id}'s stored files failed`);
    expect(String(prop(failure, 'message'))).toContain(`admin /users/${user.id}: 500`);
  });

  it('deletes every user when one user’s files cannot be removed, then names that user', async () => {
    const failing = aUser();
    const fine = aUser();
    const calls = fakeStack({
      folders: { [`${fine.id}/`]: [{ name: 'statement.csv', id: crypto.randomUUID() }] },
      storageStatus: 503,
      storageFailsFor: failing.id,
    });
    const failure: unknown = await deleteUsers([failing, fine])
      .then(() => null)
      .catch((error: unknown) => error);
    const deleted = calls.filter((c) => c.url.startsWith(`${BASE}/auth/`)).map((c) => c.url);
    expect(deleted.toSorted()).toStrictEqual(
      [failing.id, fine.id].map((id) => `${BASE}/auth/v1/admin/users/${id}`).toSorted(),
    );
    expect(calls.some((c) => c.url === OBJECTS)).toBe(true);
    expect(failure).toBeInstanceOf(AggregateError);
    expect(String(prop(failure, 'message'))).toContain(failing.id);
  });

  it('deletes every user without complaint when nothing fails', async () => {
    const users = [aUser(), aUser()];
    const calls = fakeStack({ folders: {} });
    await expect(deleteUsers(users)).resolves.toBeUndefined();
    expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(2);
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

  // A signal on each request is not yet a deadline: one that never fires (or fires after Playwright
  // has given up on the teardown) leaves the user just as surely. These fire the deadline themselves.
  it('gives up on a Storage that never answers when its deadline passes, and still deletes the user', async () => {
    const user = aUser();
    const deadlines = controlledDeadlines();
    const calls = silentStack('storage');
    const pending = failureOf(deleteUser(user));
    await vi.waitFor(() => {
      expect(kinds(calls)).toStrictEqual(['list']);
    });
    expect(deadlines).toHaveLength(1);
    expire(deadlines[0]);
    const failure = await pending;
    expect(kinds(calls)).toStrictEqual(['list', 'DELETE auth user']);
    expect(String(prop(failure, 'message'))).toContain(user.id);
    expect(errorNames(failure)).toContain('TimeoutError');
  });

  it('gives up on an Auth that never answers when its deadline passes', async () => {
    const user = aUser();
    const deadlines = controlledDeadlines();
    const calls = silentStack('auth');
    const pending = failureOf(deleteUser(user));
    await vi.waitFor(() => {
      expect(kinds(calls)).toStrictEqual(['list', 'DELETE auth user']);
    });
    expect(deadlines).toHaveLength(2);
    expire(deadlines[1]);
    expect(errorNames(await pending)).toContain('TimeoutError');
  });

  // The teardown throws so a leaked user shows up and can be cleared by hand. A bare "aborted due to
  // timeout" from a run with dozens of users says nothing about which one is still there.
  it('names the user when the Auth delete runs out of time', async () => {
    const user = aUser();
    const deadlines = controlledDeadlines();
    const calls = silentStack('auth');
    const pending = failureOf(deleteUsers([user]));
    await vi.waitFor(() => {
      expect(kinds(calls)).toStrictEqual(['list', 'DELETE auth user']);
    });
    expire(deadlines.at(-1));
    expect(String(prop(await pending, 'message'))).toContain(user.id);
  });

  // Playwright gives every test-scoped fixture's teardown, the browsers' closing included, one slot
  // of the test timeout (120 s). The two steps run one after the other, so their deadlines add up.
  it('keeps both deadlines together within half of Playwright’s teardown slot', async () => {
    const user = aUser();
    const deadlines = controlledDeadlines();
    fakeStack({ folders: { [`${user.id}/`]: [{ name: 'statement.csv', id: crypto.randomUUID() }] } });
    await deleteUser(user);
    expect(deadlines.length).toBeGreaterThan(0);
    expect(deadlines.reduce((total, d) => total + d.ms, 0)).toBeLessThanOrEqual(60_000);
  });

  it('deletes every user at the same time, so one silent Storage cannot use up the others’ teardown', async () => {
    const users = [aUser(), aUser()];
    const deadlines = controlledDeadlines();
    const calls = silentStack('storage');
    const pending = failureOf(deleteUsers(users));
    await vi.waitFor(() => {
      expect(kinds(calls)).toStrictEqual(['list', 'list']);
    });
    for (const deadline of deadlines) expire(deadline);
    const failure = await pending;
    expect(calls.filter((c) => c.url.startsWith(`${BASE}/auth/`))).toHaveLength(2);
    expect(prop(failure, 'errors')).toHaveLength(2);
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

  it('waits for a user still being created when the test ends, then deletes it', async () => {
    const stack = creationStack();
    const users = userTracker();
    // The test ends while its user is still being created: the teardown starts before the answer.
    const making = users.make('in-flight');
    await users.deleteAll();
    const user = await making;
    expect(stack.deletes).toStrictEqual([`${BASE}/auth/v1/admin/users/${user.id}`]);
  });

  it('skips a creation Auth refused and still deletes the users it made', async () => {
    const stack = creationStack();
    const users = userTracker();
    const kept = await users.make('kept');
    await expect(users.make('refused')).rejects.toThrow('admin /users: 500');
    await users.deleteAll();
    expect(stack.deletes).toStrictEqual([`${BASE}/auth/v1/admin/users/${kept.id}`]);
  });
});
