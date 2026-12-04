/**
 * Route definitions and matching for the app API. A route parses its input before any database
 * work (`parse`), then runs inside the caller's transaction (`run`): reads in a read-only
 * `withUser`, writes in `audited('app.<name>')` with an audit target and count-only detail.
 */
import type { Ctx } from '@nett/server/db.ts';
import { isUuid } from '@nett/server/platform/validate.ts';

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

export interface Route {
  method: Method;
  pattern: string;
  segments: readonly string[];
  kind: 'read' | 'write';
  body: BodyKind;
  /** Audit action of a write ('app.<name>'); null for reads. */
  action: string | null;
  /** 204 routes answer with no body. */
  status: 200 | 204;
  /** The switch this route needs on (null: always served). */
  feature: Feature | null;
  /** What runs once the write committed; null for nothing (and for every read). */
  afterCommit: AfterCommit | null;
  /** Validates the call (throws invalid_input) and returns what runs in the transaction. */
  prepare: (call: Call) => (ctx: Ctx) => Promise<Outcome>;
}

export interface ReadDef<I> {
  pattern: string;
  /** The switch this route needs on, if any. */
  feature?: Feature;
  /** Validates path and query; `noInput` for routes that take none. */
  parse: (call: Call) => I;
  run: (ctx: Ctx, input: I) => Promise<unknown>;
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

function segmentsOf(pattern: string): string[] {
  return pattern.split('/').filter((s) => s !== '');
}

export function read<I>(def: ReadDef<I>): Route {
  return {
    method: 'GET',
    pattern: def.pattern,
    segments: segmentsOf(def.pattern),
    kind: 'read',
    body: 'none',
    action: null,
    status: 200,
    feature: def.feature ?? null,
    afterCommit: null,
    prepare: (call) => {
      const input = def.parse(call);
      return async (ctx) => ({ body: await def.run(ctx, input) });
    },
  };
}

export function write<I, O>(def: WriteDef<I, O>): Route {
  return {
    method: def.method,
    pattern: def.pattern,
    segments: segmentsOf(def.pattern),
    kind: 'write',
    body: def.body ?? 'json',
    action: `app.${def.name}`,
    status: def.noContent === true ? 204 : 200,
    feature: def.feature ?? null,
    afterCommit: def.afterCommit ?? null,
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

/** Finds the route for a method and an API path (`/v1/...`). A malformed `:id` is not found. */
export function matchRoute(routes: readonly Route[], method: string, path: string): Match {
  const segments = decodeSegments(path);
  if (segments === null) return { kind: 'not_found' };
  const fitting = routes.flatMap((route) => {
    const params = fit(route, segments);
    return params === null ? [] : [{ route, params }];
  });
  if (fitting.length === 0) return { kind: 'not_found' };
  const hit = fitting.find((f) => f.route.method === method);
  if (hit === undefined) return { kind: 'method_not_allowed', allow: fitting.map((f) => f.route.method) };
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
