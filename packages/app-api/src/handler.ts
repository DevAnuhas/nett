/**
 * The app API as one Web-standard fetch handler (Node and Deno): docs/ios/ARCHITECTURE.md §4.
 * The Supabase Edge Function only builds the options and calls Deno.serve; tests drive it with
 * real Requests.
 *
 * Order of checks, cheapest and least revealing first:
 *   1. route and method                  -> 404 / 405 (OPTIONS too: no CORS, native client only)
 *   2. declared Content-Length           -> 413 (before any work)
 *   3. bearer token (JWKS)               -> 401 (500 when the key set is unreachable)
 *   4. rate limit: 120 requests / 20 writes a minute, counted before the call -> 429 + Retry-After
 *   5. body: JSON object, real size      -> 400 / 413
 *   6. input validation (zod)            -> 400; writes audit the refusal
 *   7. the use-case: reads in a read-only withUser, writes in audited('app.<name>')
 * Every Money in a response carries `formatted` (withFormattedMoney).
 */
import { withFormattedMoney } from '@nett/mcp/format.ts';
import { audit, audited, withUser } from '@nett/server/db.ts';
import type { Actor, Ctx, Sql } from '@nett/server/db.ts';
import {
  BodyTooLargeError,
  NO_STORE,
  isJsonContentType,
  parseJsonBytes,
  readBodyLimited,
} from '@nett/server/platform/http.ts';
import { KEY_SET_RETRY_AFTER_SECONDS, authenticateApp } from './auth.ts';
import type { AppAuthConfig } from './auth.ts';
import { ROUTES } from './endpoints.ts';
import { AppApiError, UNAVAILABLE_MESSAGE, errorResponse, toApiError } from './errors.ts';
import { lowerCaseIds } from './ids.ts';
import { APP_LIMITS } from './limits.ts';
import { countRequest, isFirstRefusal, overLimit, retryAfterSeconds } from './rate.ts';
import { apiPath, matchRoute } from './routes.ts';
import type { Call, Feature, Outcome, Route } from './routes.ts';

export interface AppApiOptions {
  /** The runtime role's pool (nett_app; RLS applies through withUser). */
  sql: Sql;
  /** Supabase Auth access tokens: `supabaseOAuth(<public Supabase URL>/auth/v1, <jwks url>)`. */
  auth: AppAuthConfig;
  /** Request clock (tests inject it). */
  now?: () => Date;
  /** Called with unexpected errors (never request bodies or tokens). */
  onError?: (error: unknown) => void;
  /**
   * Endpoints switched on; every other switchable one is off. Off for the first release:
   * `refile` (Change category saving a rule, review-21: its rule could lose to a more specific
   * one), until its fix is reviewed and the owner has answered. The Edge function turns none on.
   */
  features?: Readonly<Partial<Record<Feature, boolean>>>;
}

/** What a switched-off endpoint answers: 409, which the app shows in place and never signs out on. */
export const FEATURE_OFF_MESSAGES: Readonly<Record<Feature, string>> = {
  refile: "Change category isn't available yet.",
};

function bodyLimit(route: Route): number {
  return route.body === 'file' ? APP_LIMITS.maxFileBodyBytes : APP_LIMITS.maxJsonBodyBytes;
}

function declaredLength(req: Request): number | null {
  const header = req.headers.get('content-length');
  if (header === null) return null;
  const n = Number(header);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** The JSON object body of a route that takes one. */
async function readJsonBody(req: Request, route: Route): Promise<unknown> {
  if (route.body === 'none') return undefined;
  if (!isJsonContentType(req.headers.get('content-type'))) {
    throw new AppApiError('invalid_input', 'Send a JSON body with Content-Type: application/json.');
  }
  const bytes = await readBodyLimited(req, bodyLimit(route)).catch((error: unknown) => {
    if (error instanceof BodyTooLargeError) throw new AppApiError('payload_too_large', tooLarge(route));
    throw new AppApiError('invalid_input', 'The body could not be read.');
  });
  const value = parseJsonBytes(bytes);
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new AppApiError('invalid_input', 'The body must be a JSON object.');
  }
  return lowerCaseIds(value);
}

function tooLarge(route: Route): string {
  return route.body === 'file' ? 'The file is too large (at most 5 MB).' : 'The request body is too large.';
}

function success(route: Route, outcome: Outcome): Response {
  if (route.status === 204) return new Response(null, { status: 204, headers: NO_STORE });
  return Response.json(withFormattedMoney(outcome.body), { status: 200, headers: NO_STORE });
}

interface Deps {
  sql: Sql;
  now: () => Date;
  onError?: ((error: unknown) => void) | undefined;
  features: Readonly<Partial<Record<Feature, boolean>>>;
}

interface Matched {
  req: Request;
  actor: Actor;
  route: Route;
  call: Call;
}

/**
 * Reads and validates the call. A write whose input is refused is audited (outcome error), so
 * every attempt to change something leaves a row, as MCP does.
 */
async function prepareRun(deps: Deps, m: Matched): Promise<(ctx: Ctx) => Promise<Outcome>> {
  try {
    return m.route.prepare({ ...m.call, body: await readJsonBody(m.req, m.route) });
  } catch (error) {
    if (m.route.action !== null) {
      const { code } = toApiError(error);
      await audit(deps.sql, m.actor, { action: m.route.action, outcome: 'error', detail: { error: code } });
    }
    throw error;
  }
}

/** Runs a matched, authenticated route: rate limit, body, validation, the use-case. */
async function runRoute(deps: Deps, m: Matched): Promise<Response> {
  const { actor, route } = m;
  const now = deps.now();
  const isWrite = route.kind === 'write';
  const counts = await countRequest(deps.sql, actor, now, isWrite);
  if (overLimit(counts, isWrite) !== null) {
    if (isFirstRefusal(counts, isWrite)) {
      await audit(deps.sql, actor, {
        action: 'app.rate_limited',
        outcome: 'denied',
        detail: { error: 'rate_limited', write: isWrite },
      });
    }
    const retry = retryAfterSeconds(now);
    return errorResponse(
      { code: 'rate_limited', message: `Too many requests. Try again in ${retry} seconds.` },
      { 'retry-after': String(retry) },
    );
  }

  const run = await prepareRun(deps, m);
  if (route.action === null) {
    return success(route, await withUser(deps.sql, actor, run, { readOnly: true, now }));
  }
  const outcome = await audited(
    deps.sql,
    actor,
    {
      action: route.action,
      now,
      target: (o: Outcome) => o.target,
      resultDetail: (o: Outcome) => o.detail ?? {},
    },
    run,
  );
  return success(route, outcome);
}

async function handle(deps: Deps, auth: AppAuthConfig, req: Request): Promise<Response> {
  const url = new URL(req.url);
  const path = apiPath(url.pathname);
  if (path === null) return errorResponse({ code: 'not_found', message: 'No such endpoint.' });
  const match = matchRoute(ROUTES, req.method, path);
  if (match.kind === 'not_found') return errorResponse({ code: 'not_found', message: 'Not found.' });
  if (match.kind === 'method_not_allowed') {
    return errorResponse(
      { code: 'method_not_allowed', message: `Use ${match.allow.join(' or ')} here.` },
      { allow: match.allow.join(', ') },
    );
  }
  const { route, params } = match;
  if ((declaredLength(req) ?? 0) > bodyLimit(route)) {
    return errorResponse({ code: 'payload_too_large', message: tooLarge(route) });
  }

  const authed = await authenticateApp(req.headers.get('authorization'), auth);
  if (!authed.ok) {
    if (authed.kind === 'unavailable') {
      // Logged (the function's one log line), answered 503 with Retry-After and no challenge, so the
      // app retries and never signs anyone out during an Auth outage (as MCP, D-059).
      deps.onError?.(authed.cause);
      return errorResponse(
        { code: 'unavailable', message: UNAVAILABLE_MESSAGE },
        { 'retry-after': String(KEY_SET_RETRY_AFTER_SECONDS), 'cache-control': 'no-store' },
      );
    }
    return errorResponse({ code: 'unauthorized', message: authed.message }, { 'www-authenticate': 'Bearer' });
  }
  // A switched-off endpoint: refused before any body is read or anything runs.
  if (route.feature !== null && deps.features[route.feature] !== true) {
    return errorResponse({ code: 'conflict', message: FEATURE_OFF_MESSAGES[route.feature] });
  }
  return runRoute(deps, {
    req,
    actor: authed.actor,
    route,
    call: { params, query: url.searchParams, body: undefined },
  });
}

/** The app API handler: `/app/v1/...` as the Edge runtime passes it, or `/v1/...`. */
export function createAppApiHandler(opts: AppApiOptions): (req: Request) => Promise<Response> {
  const deps: Deps = {
    sql: opts.sql,
    now: opts.now ?? (() => new Date()),
    onError: opts.onError,
    features: opts.features ?? {},
  };
  return async (req) => {
    try {
      return await handle(deps, opts.auth, req);
    } catch (error) {
      const apiError = toApiError(error);
      if (apiError.code === 'internal') opts.onError?.(error);
      return errorResponse(apiError);
    }
  };
}
