/**
 * Calling the app API as the iPhone app would, against the test database: a local JWKS stands in
 * for Supabase Auth, every request goes through the real handler as `/app/v1/...` (what the Edge
 * runtime passes). Synthetic data only.
 *
 * Sessions: every token names a live Supabase Auth session (a row in auth.sessions, from
 * packages/server/test/db/fixtures/gotrue-sessions.sql), because the handler refuses one whose session
 * has ended (D-090). Deleting the test user deletes its sessions too.
 *
 * Clocks: by default every request is a minute after the previous one, so a file's own writes never
 * meet the 20-writes-a-minute limit by accident (rate.test.ts freezes the clock on purpose).
 */
import { supabaseOAuth } from '@nett/mcp/auth.ts';
import { AUTH_MESSAGES } from '../../src/auth.ts';
import type { AppAuthConfig } from '../../src/auth.ts';
import { createAppApiHandler } from '../../src/handler.ts';
import type { AppApiOptions } from '../../src/handler.ts';
import { vi } from 'vitest';
import { filesOf, ports } from '../../../server/test/db/account/deletion-kit.ts';
import { aiUseCases } from '../../../server/test/db/ai/proposal-kit.ts';
import { supabaseAdminSql, testSql } from '../../../server/test/db/helpers.ts';
import { fakeStorage } from '../../../server/test/support/fake-storage.ts';
import type { StorageFaults } from '../../../server/test/support/fake-storage.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import type { JWTPayload } from 'jose';
import { ISSUER, jwtKit } from '../unit/jwt-kit.ts';
import type { JwtKit } from '../unit/jwt-kit.ts';

export interface Reply {
  status: number;
  body: unknown;
  headers: Headers;
}

export interface CallOptions {
  query?: Record<string, string>;
  body?: unknown;
  /** Raw body text (sent as is, with `contentType`). */
  raw?: string;
  contentType?: string | null;
  headers?: Record<string, string>;
}

export interface SignInOptions {
  /** The session's end (auth.sessions.not_after); none by default, as GoTrue without a time box. */
  notAfter?: Date;
  /** Extra or replacement claims for the token. */
  claims?: JWTPayload;
}

export interface SignedIn {
  token: string;
  sessionId: string;
}

export interface Api {
  jwt: JwtKit;
  handler: (req: Request) => Promise<Response>;
  /** The token `call` sends for `user`: one live session, started on first use and kept (as the app does). */
  tokenFor: (user: TestUser) => Promise<string>;
  /** A new live session for `user`, and a one-hour token naming it. */
  signIn: (user: TestUser, opts?: SignInOptions) => Promise<SignedIn>;
  /** Calls `method path` as `user` (null: no Authorization header). */
  call: (user: TestUser | null, method: string, path: string, opts?: CallOptions) => Promise<Reply>;
  /** The request clock's current value (the last request's `now`). */
  clock: () => Date;
}

const MINUTE_MS = 60_000;

/** Starts a Supabase Auth session for `user`, as GoTrue does at sign-in; returns its id. */
export async function startSession(user: TestUser, opts: { notAfter?: Date } = {}): Promise<string> {
  const id = crypto.randomUUID();
  await testSql()`
    insert into auth.sessions (id, user_id, created_at, not_after)
    values (${id}, ${user.userId}, now(), ${opts.notAfter ?? null})`;
  return id;
}

/** Sign out everywhere: ends every session `user` has (GoTrue deletes the rows). */
export async function endSessions(user: TestUser): Promise<void> {
  await testSql()`delete from auth.sessions where user_id = ${user.userId}`;
}

/** A clock that moves one minute (and a second) on every read, from `start`. */
export function tickingClock(start: Date): () => Date {
  let t = start.getTime();
  return () => {
    t += MINUTE_MS + 1000;
    return new Date(t);
  };
}

export function buildRequest(
  token: string | null,
  method: string,
  path: string,
  opts: CallOptions = {},
): Request {
  const url = new URL(`http://localhost/app${path}`);
  for (const [key, value] of Object.entries(opts.query ?? {})) url.searchParams.set(key, value);
  const headers = new Headers({ 'x-nett-client': 'ios/1.0 (1)', ...opts.headers });
  if (token !== null) headers.set('authorization', `Bearer ${token}`);
  let body: string | undefined;
  if (opts.raw !== undefined) body = opts.raw;
  else if (opts.body !== undefined) body = JSON.stringify(opts.body);
  const contentType = opts.contentType === undefined ? 'application/json' : opts.contentType;
  if (body !== undefined && contentType !== null) headers.set('content-type', contentType);
  return new Request(url, { method, headers, body });
}

export async function readReply(res: Response): Promise<Reply> {
  const raw = await res.text();
  return {
    status: res.status,
    body: raw === '' ? null : (JSON.parse(raw) as unknown),
    headers: res.headers,
  };
}

/**
 * The handler as the Edge Function builds it, with a local key set; `auth` replaces the key set
 * the handler verifies with (tokens are still signed by the local kit).
 */
export async function appApi(
  opts: Pick<
    AppApiOptions,
    | 'now'
    | 'features'
    | 'onError'
    | 'removeOwnerFiles'
    | 'accountDeletion'
    | 'countStartOverThings'
    | 'demo'
    | 'ai'
    | 'explanationUseCases'
    | 'readPdf'
    | 'statementSeams'
  > & {
    auth?: AppAuthConfig;
  } = {},
): Promise<Api> {
  const jwt = await jwtKit();
  let last = new Date();
  const source = opts.now ?? tickingClock(new Date());
  const now = () => {
    last = source();
    return last;
  };
  const handler = createAppApiHandler({
    sql: testSql(),
    auth: opts.auth ?? jwt.auth,
    now,
    features: opts.features,
    onError: opts.onError,
    removeOwnerFiles: opts.removeOwnerFiles,
    accountDeletion: opts.accountDeletion,
    ai: opts.ai,
    explanationUseCases: opts.explanationUseCases,
    countStartOverThings: opts.countStartOverThings,
    demo: opts.demo,
    readPdf: opts.readPdf,
    statementSeams: opts.statementSeams,
  });
  const signIn = async (user: TestUser, signInOpts: SignInOptions = {}): Promise<SignedIn> => {
    const sessionId = await startSession(user, { notAfter: signInOpts.notAfter });
    const claims = { email: user.email, session_id: sessionId, ...signInOpts.claims };
    return { token: await jwt.token(user.userId, claims, { expiresIn: '1h' }), sessionId };
  };
  const tokens = new Map<string, string>();
  const tokenFor = async (user: TestUser): Promise<string> => {
    const cached = tokens.get(user.userId);
    if (cached !== undefined) return cached;
    const { token } = await signIn(user);
    tokens.set(user.userId, token);
    return token;
  };
  return {
    jwt,
    handler,
    tokenFor,
    signIn,
    clock: () => last,
    call: async (user, method, path, callOpts = {}) => {
      const token = user === null ? null : await tokenFor(user);
      return readReply(await handler(buildRequest(token, method, path, callOpts)));
    },
  };
}

/** Exercise the real proposal code without using project-wide gate settings or budget reservations. */
export async function appApiWithScriptedAi(opts: Pick<AppApiOptions, 'ai' | 'now'>): Promise<Api> {
  return appApi({ ...opts, explanationUseCases: aiUseCases() });
}

/**
 * A demo Auth Admin for the handler (AppApiOptions.demo): mints `userId` a magic link with
 * `tokenHash`, recording each email it is asked for.
 */
export function demoMinting(
  userId: string,
  tokenHash: string,
): { asked: string[]; authAdmin: NonNullable<AppApiOptions['demo']>['authAdmin'] } {
  const asked: string[] = [];
  const authAdmin = {
    mintSignIn: async (email: string) => {
      asked.push(email);
      return { userId, tokenHash, verificationType: 'magiclink' };
    },
  };
  return { asked, authAdmin };
}

/** The handler with Delete account's Storage and Auth Admin: the server tests' fakes. */
export interface DeletionApi {
  api: Api;
  /**
   * Runs `fn` with a fake bucket holding `user`'s stored files as the global fetch (failing as
   * `faults` say), then removes it.
   */
  withFiles: <T>(user: TestUser, fn: () => Promise<T>, faults?: StorageFaults) => Promise<T>;
  /** Closes the pool the Auth fake deletes users with. */
  end: () => Promise<void>;
}

/**
 * Delete account as the Edge function wires it, over the server tests' fakes: Storage (an in-memory
 * bucket installed as the global fetch, only while `withFiles` runs) and Auth (deletes the user as
 * Auth does, through supabase_admin).
 */
export async function appApiForDeletion(opts: { now?: () => Date } = {}): Promise<DeletionApi> {
  const admin = supabaseAdminSql();
  const { ports: deletion } = ports(admin);
  const api = await appApi({
    now: opts.now,
    accountDeletion: { storage: deletion.storage, authAdmin: deletion.authAdmin },
  });
  return {
    api,
    withFiles: async (user, fn, faults) => {
      fakeStorage(filesOf(user.userId), faults);
      try {
        return await fn();
      } finally {
        vi.unstubAllGlobals();
      }
    },
    end: async () => admin.end({ timeout: 0 }),
  };
}

/** Supabase Auth's key set during an outage: nothing listens on port 1. */
const UNREACHABLE_JWKS = 'http://127.0.0.1:1/auth/v1/.well-known/jwks.json';

/**
 * The handler configured as the Edge Function configures it (`supabaseOAuth`) while Supabase
 * Auth's key set cannot be reached: an authenticated call is a 503 with Retry-After, never a 401
 * (B-003, D-059).
 */
export async function appApiDuringAuthOutage(): Promise<Api> {
  return appApi({ auth: supabaseOAuth(ISSUER, UNREACHABLE_JWKS) });
}

/** A token whose session has ended, as the app sees it: the same 401 as any token that no longer works (D-090). */
export const ENDED_SESSION = {
  status: 401,
  challenge: 'Bearer',
  body: { error: { code: 'unauthorized', message: AUTH_MESSAGES.invalid } },
};

/** The parts of a reply `ENDED_SESSION` describes. */
export function sessionRefusal(reply: Reply): unknown {
  return { status: reply.status, challenge: reply.headers.get('www-authenticate'), body: reply.body };
}

/** What a person's account shows of a request: the profile's digest hour, audit rows, rate counts. */
export async function accountTraces(
  user: TestUser,
): Promise<{ digestHour: number; audited: number; counted: number }> {
  const [row] = await testSql()<{ digestHour: number; audited: number; counted: number }[]>`
    select
      (select digest_hour from nett.profiles where owner_id = ${user.userId})::int as "digestHour",
      (select count(*)::int from nett.audit_log where owner_id = ${user.userId}) as audited,
      (select count(*)::int from nett.app_rate where owner_id = ${user.userId}) as counted`;
  return row ?? { digestHour: -1, audited: -1, counted: -1 };
}

/** The `error.code` of an error reply ('' when the body is not the envelope). */
export function errorCode(reply: Reply): string {
  const error: unknown =
    typeof reply.body === 'object' && reply.body !== null ? Reflect.get(reply.body, 'error') : null;
  const code: unknown = typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : null;
  return typeof code === 'string' ? code : '';
}

/** A field of an object reply body (undefined when absent). */
export function field(reply: unknown, ...path: (string | number)[]): unknown {
  let value: unknown =
    typeof reply === 'object' && reply !== null && 'status' in reply && 'headers' in reply
      ? Reflect.get(reply, 'body')
      : reply;
  for (const key of path) {
    if (typeof value !== 'object' || value === null) return undefined;
    value = Reflect.get(value, key);
  }
  return value;
}

/** `field` that must be a string. */
export function text(reply: unknown, ...path: (string | number)[]): string {
  const value = field(reply, ...path);
  if (typeof value !== 'string') {
    throw new TypeError(`expected a string at ${path.join('.')}, got ${typeof value}`);
  }
  return value;
}

/** `field` that must be a list (an empty list when it is not one). */
export function items(reply: unknown, ...path: (string | number)[]): unknown[] {
  const value = field(reply, ...path);
  return Array.isArray(value) ? value : [];
}

/**
 * An open question of the group labelled `label` that is NOT its representative, found as the app
 * can: the group's sample transactions, then each one's open `questionId`. The queue never lists
 * such a member on its own; a `?q=<id>` link can still name it.
 */
export async function groupMemberQuestion(api: Api, user: TestUser, label: string): Promise<string> {
  const queue = await api.call(user, 'GET', '/v1/questions', { query: { limit: '200' } });
  const group = items(queue, 'groups').find((g) => field(g, 'label') === label);
  if (group === undefined) throw new Error(`no group ${label}`);
  const representative = text(group, 'representativeQuestionId');
  const details = await Promise.all(
    items(group, 'sample').map(async (txn) => api.call(user, 'GET', `/v1/transactions/${text(txn, 'id')}`)),
  );
  const member = details
    .map((detail) => field(detail, 'questionId'))
    .find((id): id is string => typeof id === 'string' && id !== representative);
  if (member === undefined) throw new Error(`group ${label} has no member besides its representative`);
  return member;
}

/** The keys of an object value, sorted (none for anything else). */
export function keysOf(value: unknown): string[] {
  return typeof value === 'object' && value !== null ? Object.keys(value).toSorted() : [];
}

/**
 * A new synthetic APNs device token: 64 lower-case hex characters, random. Registering a token takes
 * it from whoever held it (nett.apns_tokens_take_over), and test files run side by side on one
 * database, so a fixed token shared by two files lets one take the other's mid-test.
 */
export function apnsToken(): string {
  return `${crypto.randomUUID()}${crypto.randomUUID()}`.replaceAll('-', '');
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
export const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/u;

export interface AuditRow {
  action: string;
  outcome: string;
  actor_type: string;
  actor_label: string | null;
  target_type: string | null;
  target_id: string | null;
  detail: Record<string, unknown>;
}

/** The user's audit rows written by the app (label 'Nett for iPhone'), oldest first. */
export async function appAudit(user: TestUser): Promise<AuditRow[]> {
  const rows = await testSql()<AuditRow[]>`
    select action, outcome, actor_type::text, actor_label, target_type, target_id, detail
    from nett.audit_log where owner_id = ${user.userId} and actor_label = 'Nett for iPhone' order by id`;
  return [...rows];
}

/** Each of the app's audit rows for the user (oldest first), as `pick` sees it. */
export async function auditRows<T>(user: TestUser, pick: (row: AuditRow) => T): Promise<T[]> {
  const rows = await appAudit(user);
  return rows.map((row) => pick(row));
}

/** Each of the app's audit rows for the user as `[action, outcome, detail.error or '-']`. */
export async function auditOutcomes(user: TestUser): Promise<string[][]> {
  return auditRows(user, (row) => {
    const { error } = row.detail;
    return [row.action, row.outcome, typeof error === 'string' ? error : '-'];
  });
}
