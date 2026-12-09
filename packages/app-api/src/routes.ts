/**
 * Route definitions and matching for the app API. A route parses its input before any database
 * work (`parse`), then runs inside the caller's transaction (`run`): reads in a read-only
 * `withUser`, writes in `audited('app.<name>')` with an audit target and count-only detail.
 */
import type { AccountDeletionPorts } from '@nett/server/account-deletion.ts';
import type { ExplainUseCases } from '@nett/server/ai/explain.ts';
import type { AiPorts } from '@nett/server/contracts-ai-model.ts';
import type { Actor, Ctx, Sql } from '@nett/server/db.ts';
import type { LearnDeps } from '@nett/server/formats/learn-statement.ts';
import type { OfferSeams } from '@nett/server/formats/offer.ts';
import type { PdfReader } from '@nett/server/formats/upload.ts';
import type { DemoSignIn } from '@nett/server/platform/demo-auth.ts';
import { isUuid } from '@nett/server/platform/validate.ts';
import type { StartOverThingCounts } from '@nett/server/workspace.ts';

export type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';
/** none: no body is read; json: <= 64 KB; file: base64 files, <= 7.5 MB. */
export type BodyKind = 'none' | 'json' | 'file';

export interface Call {
  /** Path parameters; `id` is always a UUID (lower case). */
  params: Readonly<Record<string, string>>;
  query: URLSearchParams;
  /** The parsed JSON body (an object), or undefined for routes without a body. */
  body: unknown;
}

export interface AuditTarget {
  type: string;
  id: string;
}

/** What a route's run produced: the response body and what its audit row records. */
export interface Outcome {
  body: unknown;
  target?: AuditTarget;
  detail?: Record<string, unknown>;
}

/**
 * Endpoints that can be switched off for a release: off unless the handler turns them on
 * (`AppApiOptions.features`). A switched-off route answers 409 before anything runs.
 */
export type Feature = 'refile';

/**
 * Work for after a write's transaction committed, run by the handler with its own services (never
 * inside the transaction, never when the write failed). `remove_owner_files`: the owner's stored
 * statement files and receipt photos, as the web's Start over removes them.
 */
export type AfterCommit = 'remove_owner_files';

/** The services an `own` route can use beyond the database (AppApiOptions); null when absent. */
export interface OwnServices {
  /** Storage and Auth Admin for deleting an account; null without the function's secret key. */
  accountDeletion: Omit<AccountDeletionPorts, 'onStepError'> | null;
  /** Bound at the runtime boundary. Without a model port, Explain and Answer report AI off. */
  ai?: AiPorts | null;
  /** Lets the DB contract tests exercise real proposals with the isolated test gate and spend seams. */
  explanationUseCases?: ExplainUseCases;
  /**
   * Reads a PDF: the PDF function from Deno (statement-files-client.ts), in-process in tests.
   * Absent: a PDF that would be read answers 503 (statement-files.ts).
   */
  readPdf?: PdfReader;
  /** A test seam for statement uploads (learning's switch, gate and spend); production leaves it unset. */
  statementSeams?: StatementSeams;
}

/** What the DB tests put in place of learning's real seams (statement-files.ts). */
export interface StatementSeams {
  learn?: LearnDeps;
  offer?: OfferSeams;
  on?: () => boolean;
}

/**
 * What an `own` route runs with: the pool and the actor, not a transaction of the handler's. Its
 * use-case spans several transactions, Storage and Auth, and audits itself (deleting an account,
 * as the web runs it outside `mutate()`).
 */
export interface OwnEnv {
  sql: Sql;
  actor: Actor;
  now: Date;
  services: OwnServices;
  /** The function's log, for what the route reports but never answers with. */
  onError: (error: unknown) => void;
}

/**
 * The services a `public` route can use (AppApiOptions), each a whole use-case with the pool and
 * its other ports already bound in; null when absent.
 */
export interface PublicServices {
  /**
   * One demo sign-in (platform/demo-auth.ts demoSignIn, audited as the app's), with the function's
   * Auth Admin and demo email. Null when the function has no demo email or secret key.
   */
  demoSignIn: (() => Promise<DemoSignIn>) | null;
}

/**
 * What a `public` route runs with. Nobody signed in for it, so it gets no actor, no transaction and
 * no pool: it can reach nobody's data, only the use-cases its services bind.
 */
export interface PublicEnv {
  now: Date;
  services: PublicServices;
  /** The function's log, for what the route reports but never answers with. */
  onError: (error: unknown) => void;
}

export interface Route {
  method: Method;
  pattern: string;
  /**
   * A versioned extension of the route at the same method and pattern, served only to a call that
   * asks for exactly it (`?capability=<name>`, once); null for the route every other call gets.
   * Installed apps never ask, so they keep the route they were built against.
   */
  capability: string | null;
  segments: readonly string[];
  /**
   * `own`: runs outside the handler's transaction (`own` below), counted as a write. `public`: no
   * sign-in, no body, no rate count (`publicRoute` below).
   */
  kind: 'read' | 'write' | 'own' | 'public';
  body: BodyKind;
  /**
   * The action a refused body or input is audited under, and a write's use-case: 'app.<name>' for
   * a write, the use-case's own action for an own route (it audits the rest itself); null for reads.
   */
  action: string | null;
  /** 204 routes answer with no body. */
  status: 200 | 204;
  /** The switch this route needs on (null: always served). */
  feature: Feature | null;
  /** What runs once the write committed; null for nothing (and for every read). */
  afterCommit: AfterCommit | null;
  /** Validates the call (throws invalid_input) and returns what runs in the transaction. */
  prepare: (call: Call, env: ReadEnv) => (ctx: Ctx) => Promise<Outcome>;
  /** An `own` route's run (validated first, like `prepare`); null for reads and writes. */
  own: ((call: Call) => (env: OwnEnv) => Promise<unknown>) | null;
  /** A `public` route's run; null for every other kind. */
  publicRun: ((env: PublicEnv) => Promise<unknown>) | null;
}

/** Where a read reports a failure it recovered from (the function's log, never the answer). */
export type Report = (error: unknown) => void;

/** What a read may use beyond its transaction (AppApiOptions); null: the real one. */
export interface ReadServices {
  /** Start over's counts. A test seam: production leaves it null (workspace.countStartOverThings). */
  countStartOverThings: ((ctx: Ctx) => Promise<StartOverThingCounts>) | null;
}

/** What a read's run gets besides its transaction and input. Most reads use none of it. */
export interface ReadEnv {
  report: Report;
  services: ReadServices;
}

export interface ReadDef<I> {
  pattern: string;
  /** The switch this route needs on, if any. */
  feature?: Feature;
  /** Validates path and query; `noInput` for routes that take none. */
  parse: (call: Call) => I;
  run: (ctx: Ctx, input: I, env: ReadEnv) => Promise<unknown>;
}

/** The parse of a route that takes no input. */
export function noInput(): null {
  return null;
}

export interface WriteDef<I, O> {
  method: Exclude<Method, 'GET'>;
  pattern: string;
  /** Default 'json'. */
  body?: BodyKind;
  /** The part after 'app.', e.g. 'add_transaction'. */
  name: string;
  /** The switch this route needs on, if any. */
  feature?: Feature;
  parse: (call: Call) => I;
  run: (ctx: Ctx, input: I) => Promise<O>;
  /** Answer 204 with no body (the output is only used for the audit row). */
  noContent?: boolean;
  target?: (output: O) => AuditTarget | undefined;
  /** Counts only: never names, text or amounts. */
  detail?: (output: O) => Record<string, unknown>;
  /** What the handler runs after the commit (routes.ts AfterCommit). */
  afterCommit?: AfterCommit;
}

export interface PublicDef {
  method: 'POST';
  pattern: string;
  run: (env: PublicEnv) => Promise<unknown>;
}

export interface OwnDef<I> {
  method: Exclude<Method, 'GET'>;
  pattern: string;
  /** The capability this route extends its pattern with (Route.capability); default none. */
  capability?: string;
  /** Default 'json'. */
  body?: BodyKind;
  /** The use-case's own audit action, which a refused body or input is audited under too. */
  action: string;
  /** Validates the body; the run gets what it returns. */
  parse: (call: Call) => I;
  run: (env: OwnEnv, input: I) => Promise<unknown>;
}

function segmentsOf(pattern: string): string[] {
  return pattern.split('/').filter((s) => s !== '');
}

export function read<I>(def: ReadDef<I>): Route {
  return {
    method: 'GET',
    pattern: def.pattern,
    segments: segmentsOf(def.pattern),
    capability: null,
    kind: 'read',
    body: 'none',
    action: null,
    status: 200,
    feature: def.feature ?? null,
    afterCommit: null,
    own: null,
    publicRun: null,
    prepare: (call, env) => {
      const input = def.parse(call);
      return async (ctx) => ({ body: await def.run(ctx, input, env) });
    },
  };
}

export function write<I, O>(def: WriteDef<I, O>): Route {
  return {
    method: def.method,
    pattern: def.pattern,
    segments: segmentsOf(def.pattern),
    capability: null,
    kind: 'write',
    body: def.body ?? 'json',
    action: `app.${def.name}`,
    status: def.noContent === true ? 204 : 200,
    feature: def.feature ?? null,
    afterCommit: def.afterCommit ?? null,
    own: null,
    publicRun: null,
    prepare: (call) => {
      const input = def.parse(call);
      return async (ctx) => {
        const output = await def.run(ctx, input);
        return {
          body: def.noContent === true ? null : output,
          target: def.target?.(output),
          detail: def.detail?.(output),
        };
      };
    },
  };
}

export type Match =
  | { kind: 'route'; route: Route; params: Record<string, string> }
  | { kind: 'not_found' }
  | { kind: 'method_not_allowed'; allow: Method[] };

/** Path parameters when `segments` fit the route's pattern (ids are checked later). */
function fit(route: Route, segments: readonly string[]): Record<string, string> | null {
  if (route.segments.length !== segments.length) return null;
  const params: Record<string, string> = {};
  for (const [i, part] of route.segments.entries()) {
    const value = segments[i] ?? '';
    if (part.startsWith(':')) params[part.slice(1)] = value;
    else if (part !== value) return null;
  }
  return params;
}

function decodeSegments(path: string): string[] | null {
  try {
    return path
      .split('/')
      .filter((s) => s !== '')
      .map((s) => decodeURIComponent(s));
  } catch {
    return null;
  }
}

/** The one capability a call asks for (`?capability=<name>`), or null: none, or more than one. */
export function requestedCapability(query: URLSearchParams): string | null {
  const values = query.getAll('capability');
  return values.length === 1 ? (values[0] ?? null) : null;
}

/**
 * Finds the route for a method and an API path (`/v1/...`). A malformed `:id` is not found. Of the
 * routes at the same method and pattern, a call that asks for a route's capability gets that
 * route, and any other call the route without one (Route.capability).
 */
export function matchRoute(
  routes: readonly Route[],
  method: string,
  path: string,
  capability: string | null = null,
): Match {
  const segments = decodeSegments(path);
  if (segments === null) return { kind: 'not_found' };
  const fitting = routes.flatMap((route) => {
    const params = fit(route, segments);
    return params === null ? [] : [{ route, params }];
  });
  if (fitting.length === 0) return { kind: 'not_found' };
  const withMethod = fitting.filter((f) => f.route.method === method);
  if (withMethod.length === 0) {
    return { kind: 'method_not_allowed', allow: [...new Set(fitting.map((f) => f.route.method))] };
  }
  const hit =
    withMethod.find((f) => f.route.capability !== null && f.route.capability === capability) ??
    withMethod.find((f) => f.route.capability === null);
  if (hit === undefined) return { kind: 'not_found' };
  if (hit.params.id !== undefined) {
    if (!isUuid(hit.params.id)) return { kind: 'not_found' };
    hit.params.id = hit.params.id.toLowerCase();
  }
  return { kind: 'route', route: hit.route, params: hit.params };
}

const PREFIXES = ['/functions/v1/app', '/app'] as const;

/**
 * The API path of a request path: the Edge runtime passes `/app/v1/...` (the function name
 * first); behind another proxy it can be `/functions/v1/app/v1/...` or just `/v1/...`. Trailing
 * slashes are ignored. Null when the path is not under `/v1`.
 */
export function apiPath(pathname: string): string | null {
  const prefix = PREFIXES.find((p) => pathname === p || pathname.startsWith(`${p}/`));
  const rest = (prefix === undefined ? pathname : pathname.slice(prefix.length)).replace(/\/+$/u, '');
  return rest === '/v1' || rest.startsWith('/v1/') ? rest : null;
}

/**
 * A route whose use-case runs outside the handler's transaction and audits itself (OwnEnv). Its
 * `prepare` is never called: the handler runs `own`; a call to it is a bug, said as one.
 */
export function own<I>(def: OwnDef<I>): Route {
  return {
    method: def.method,
    pattern: def.pattern,
    segments: segmentsOf(def.pattern),
    capability: def.capability ?? null,
    kind: 'own',
    body: def.body ?? 'json',
    action: def.action,
    status: 200,
    feature: null,
    afterCommit: null,
    own: (call) => {
      const input = def.parse(call);
      return async (env) => def.run(env, input);
    },
    publicRun: null,
    prepare: () => async () => {
      throw new Error(`${def.pattern} is an own route: it never runs in the handler's transaction`);
    },
  };
}

/**
 * A route nobody signs in for (only `POST /v1/demo/session`; routes.test.ts pins the set). The
 * handler skips the token, the session check, the feature switch and the rate count, refuses any
 * body, and runs it with PublicEnv: no actor, no transaction, no pool. Its `prepare` is never
 * called; a call to it is a bug, said as one.
 */
export function publicRoute(def: PublicDef): Route {
  return {
    method: def.method,
    pattern: def.pattern,
    segments: segmentsOf(def.pattern),
    capability: null,
    kind: 'public',
    body: 'none',
    action: null,
    status: 200,
    feature: null,
    afterCommit: null,
    own: null,
    publicRun: def.run,
    prepare: () => async () => {
      throw new Error(`${def.pattern} is a public route: it never runs in a transaction`);
    },
  };
}
