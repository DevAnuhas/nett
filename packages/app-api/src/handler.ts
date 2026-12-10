/**
 * The app API as one Web-standard fetch handler (Node and Deno): docs/ios/ARCHITECTURE.md §4.
 * The Supabase Edge Function only builds the options and calls Deno.serve; tests drive it with
 * real Requests.
 *
 * Order of checks, cheapest and least revealing first:
 *   1. route and method                  -> 404 / 405 (OPTIONS too: no CORS, native client only)
 *      A `public` route (only POST /v1/demo/session) then refuses any body (400) and runs with
 *      PublicEnv: no token, session check, feature switch or rate count (steps 2-10 are not its).
 *   2. declared Content-Length           -> 413 (before any work)
 *   3. bearer token (JWKS) and its claims (never an OAuth client) -> 401 (503 when the key set is
 *      unreachable)
 *   4. the token's session is still live (session.ts, D-090) -> 401 (503 when the database cannot
 *      answer); the first database query
 *   5. a switched-off endpoint           -> 409
 *   6. rate limit: 120 requests / 20 writes a minute, counted before the call -> 429 + Retry-After
 *   7. body: JSON object, real size      -> 400 / 413
 *   8. input validation (zod)            -> 400; writes and own routes audit the refusal (under
 *      the route's action: `app.<name>`, or an own route's use-case action, e.g. account.delete)
 *   9. the use-case: reads in a read-only withUser, writes in audited('app.<name>'), own routes
 *      outside the handler's transaction (their use-case runs its own and audits itself)
 *  10. after the commit, a route's AfterCommit (Start over: the owner's stored files)
 * Every Money in a response carries `formatted` (withFormattedMoney).
 */
import { withFormattedMoney } from '@nett/mcp/format.ts';
import { audit, audited, withUser } from '@nett/server/db.ts';
import type { Actor, Ctx, Sql } from '@nett/server/db.ts';
import { NO_STORE } from '@nett/server/platform/http.ts';
import { removeStartOverFiles } from '@nett/server/platform/start-over-files.ts';
// One wait for both sign-in checks (the key set and the session); auth.ts keeps its own name for it.
import {
  AUTH_MESSAGES,
  KEY_SET_RETRY_AFTER_SECONDS as SIGN_IN_RETRY_AFTER_SECONDS,
  authenticateApp,
} from './auth.ts';
import type { AppAuthConfig } from './auth.ts';
import { ROUTES } from './endpoints.ts';
import { bodyLimit, declaredLength, readJsonBody, refuseAnyBody, tooLarge } from './body.ts';
import { UNAVAILABLE_MESSAGE, errorResponse, toApiError } from './errors.ts';
import { boundDemoSignIn } from './demo.ts';
import type { DemoConfig } from './demo.ts';
import { countRequest, isFirstRefusal, overLimit, retryAfterSeconds } from './rate.ts';
// oxlint-disable-next-line import/max-dependencies -- the handler wires every stage of a request: Start over's file clean-up (shared with the web) and the demo's sign-in included
import { apiPath, matchRoute, requestedCapability } from './routes.ts';
import type {
  Call,
  Feature,
  Outcome,
  OwnEnv,
  OwnServices,
  PublicEnv,
  PublicServices,
  ReadEnv,
  ReadServices,
  Route,
} from './routes.ts';
import { checkSession } from './session.ts';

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
   * `refile` (Change category saving a rule), until the owner has answered. The Edge function
   * turns none on.
   */
  features?: Readonly<Partial<Record<Feature, boolean>>>;
  /**
   * Deletes every stored object under the owner's folder (statement files, receipt photos):
   * `removeOwnerObjects` with the project's Storage key, as the web's Start over. Absent when the
   * function has no Storage key: a reset then reports that its files stayed (onError).
   */
  removeOwnerFiles?: (userId: string) => Promise<number>;
  /**
   * Storage and Auth Admin for deleting an account (the function's secret key). Absent: deleting is
   * refused before anything changes (503).
   */
  accountDeletion?: OwnServices['accountDeletion'];
  /** The optional model port shared by Explain and Answer. */
  ai?: OwnServices['ai'];
  /** Optional server-side dependency for the scripted contract tests. */
  explanationUseCases?: OwnServices['explanationUseCases'];
  /**
   * Reads a PDF for `POST /v1/imports?capability=statement-files-v1`: the PDF function
   * (statement-files-client.ts httpPdfReader). Absent: a PDF that would be read answers 503.
   */
  readPdf?: OwnServices['readPdf'];
  /** A test seam for statement uploads; production leaves it unset (routes.ts StatementSeams). */
  statementSeams?: OwnServices['statementSeams'];
  /**
   * A test seam, never set from a request: the DB tests make Start over's counting fail on purpose.
   * Production leaves it unset (workspace.countStartOverThings).
   */
  countStartOverThings?: ReadServices['countStartOverThings'];
  /**
   * "Explore the demo" (POST /v1/demo/session): the Auth Admin (the function's secret key), the
   * demo account's email (DEMO_USER_EMAIL) and the demo's own pool. Absent: the route says the demo
   * isn't available (409).
   */
  demo?: DemoConfig;
}

/** What a switched-off endpoint answers: 409, which the app shows in place and never signs out on. */
export const FEATURE_OFF_MESSAGES: Readonly<Record<Feature, string>> = {
  refile: "Change category isn't available yet.",
};

/** A token that does not (or no longer) sign anyone in: the app refreshes, and signs out if that fails. */
function unauthorized(message: string): Response {
  return errorResponse({ code: 'unauthorized', message }, { 'www-authenticate': 'Bearer' });
}

/**
 * Sign-in could not be checked (Auth's key set or the session check unreachable): 503 with
 * Retry-After and no challenge, so the app retries and never signs anyone out (as MCP, D-059).
 */
function signInUnchecked(): Response {
  return errorResponse(
    { code: 'unavailable', message: UNAVAILABLE_MESSAGE },
    { 'retry-after': String(SIGN_IN_RETRY_AFTER_SECONDS), 'cache-control': 'no-store' },
  );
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
  removeOwnerFiles: ((userId: string) => Promise<number>) | null;
  services: OwnServices;
  /** What reads get besides their transaction: the log for a failure they recover from, services. */
  readEnv: ReadEnv;
  /** The use-cases a `public` route may run, bound to the pool by the handler. */
  publicServices: PublicServices;
}

/**
 * After a reset committed: the owner's stored statement files and receipt photos (AfterCommit
 * `remove_owner_files`), through the clean-up the web's Start over shares
 * (platform/start-over-files.ts). A failure is reported, never answered: the reset has happened and
 * the response says so. It can be traced: the log line names Start over and the owner,
 * and an `app.reset_workspace_files` row (outcome `error`, detail `{ error }`) follows the reset's
 * own rows in the activity log.
 */
async function removeOwnerFiles(deps: Deps, actor: Actor): Promise<void> {
  await removeStartOverFiles({
    ownerId: actor.userId,
    remove: deps.removeOwnerFiles,
    record: async (detail) =>
      audit(deps.sql, actor, { action: 'app.reset_workspace_files', outcome: 'error', detail }),
    onError: (error) => deps.onError?.(error),
  });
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
    return m.route.prepare({ ...m.call, body: await readJsonBody(m.req, m.route) }, deps.readEnv);
  } catch (error) {
    await auditRefusal(deps, m, error);
    throw error;
  }
}

/** A write's or own route's refused body or input: audited under the route's action, the code only. */
async function auditRefusal(deps: Deps, m: Matched, error: unknown): Promise<void> {
  if (m.route.action === null) return;
  const { code } = toApiError(error);
  await audit(deps.sql, m.actor, { action: m.route.action, outcome: 'error', detail: { error: code } });
}

/**
 * How long an own route's rate count waits for a connection. Its use-case bounds its own steps;
 * bounding the count before it keeps the whole request's time known (a busy pool is a 500 before
 * anything ran, never a hang the platform cuts).
 */
const OWN_COUNT_ACQUIRE_TIMEOUT_MS = 5000;

/** Runs a matched, authenticated route: rate limit, body, validation, the use-case. */
async function runRoute(deps: Deps, m: Matched): Promise<Response> {
  const { actor, route } = m;
  const now = deps.now();
  const isWrite = route.kind !== 'read';
  const counts = await countRequest(deps.sql, actor, now, {
    isWrite,
    acquireTimeoutMs: route.kind === 'own' ? OWN_COUNT_ACQUIRE_TIMEOUT_MS : undefined,
  });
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

  if (route.own !== null) return runOwn(deps, m, route.own, now);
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
  if (route.afterCommit === 'remove_owner_files') await removeOwnerFiles(deps, actor);
  return success(route, outcome);
}

/**
 * Runs an `own` route: its body read and validated (a refusal audited as a write's is), then its
 * use-case with the pool, the actor and the services, outside any transaction of the handler's
 * (it audits itself).
 */
async function runOwn(deps: Deps, m: Matched, run: NonNullable<Route['own']>, now: Date): Promise<Response> {
  const start = await startOwn(deps, m, run);
  const output = await start({
    sql: deps.sql,
    actor: m.actor,
    now,
    services: deps.services,
    onError: (error) => deps.onError?.(error),
  });
  return success(m.route, { body: output });
}

/** An own route's body read and validated, as `prepareRun` does a write's (a refusal audited). */
async function startOwn(
  deps: Deps,
  m: Matched,
  run: NonNullable<Route['own']>,
): Promise<(env: OwnEnv) => Promise<unknown>> {
  try {
    return run({ ...m.call, body: await readJsonBody(m.req, m.route) });
  } catch (error) {
    await auditRefusal(deps, m, error);
    throw error;
  }
}

/**
 * Runs a `public` route: any body refused (400, whatever its size), then its run with no actor,
 * transaction or pool. Its answer and errors go through the same envelope and headers as every
 * other route's.
 */
async function runPublic(
  deps: Deps,
  req: Request,
  route: Route,
  run: (env: PublicEnv) => Promise<unknown>,
): Promise<Response> {
  await refuseAnyBody(req);
  const output = await run({
    now: deps.now(),
    services: deps.publicServices,
    onError: (error) => deps.onError?.(error),
  });
  return success(route, { body: output });
}

async function handle(deps: Deps, auth: AppAuthConfig, req: Request): Promise<Response> {
  const url = new URL(req.url);
  const path = apiPath(url.pathname);
  if (path === null) return errorResponse({ code: 'not_found', message: 'No such endpoint.' });
  const match = matchRoute(ROUTES, req.method, path, requestedCapability(url.searchParams));
  if (match.kind === 'not_found') return errorResponse({ code: 'not_found', message: 'Not found.' });
  if (match.kind === 'method_not_allowed') {
    return errorResponse(
      { code: 'method_not_allowed', message: `Use ${match.allow.join(' or ')} here.` },
      { allow: match.allow.join(', ') },
    );
  }
  const { route, params } = match;
  // Nobody signs in for a public route: none of the checks below are its (runPublic).
  if (route.publicRun !== null) return runPublic(deps, req, route, route.publicRun);
  if ((declaredLength(req) ?? 0) > bodyLimit(route)) {
    return errorResponse({ code: 'payload_too_large', message: tooLarge(route) });
  }

  const authed = await authenticateApp(req.headers.get('authorization'), auth);
  if (!authed.ok) {
    if (authed.kind === 'unavailable') {
      deps.onError?.(authed.cause); // logged: at most one line per request
      return signInUnchecked();
    }
    return unauthorized(authed.message);
  }
  // A valid signature is not a live session (D-090): signed out everywhere, timed out or deleted,
  // the token is refused before anything is counted, audited or read.
  const live = await checkSession(deps.sql, { userId: authed.userId, sessionId: authed.sessionId });
  if (live.kind === 'unknown') {
    deps.onError?.(live.cause);
    return signInUnchecked();
  }
  if (live.kind === 'signed-out') return unauthorized(AUTH_MESSAGES.invalid);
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
    removeOwnerFiles: opts.removeOwnerFiles ?? null,
    services: {
      accountDeletion: opts.accountDeletion ?? null,
      ai: opts.ai ?? null,
      explanationUseCases: opts.explanationUseCases,
      ...(opts.readPdf === undefined ? {} : { readPdf: opts.readPdf }),
      ...(opts.statementSeams === undefined ? {} : { statementSeams: opts.statementSeams }),
    },
    readEnv: {
      report: (error) => opts.onError?.(error),
      services: { countStartOverThings: opts.countStartOverThings ?? null },
    },
    publicServices: {
      demoSignIn:
        opts.demo === undefined
          ? null
          : boundDemoSignIn({ demo: opts.demo, report: (error) => opts.onError?.(error) }),
    },
  };
  return async (req) => {
    try {
      return await handle(deps, opts.auth, req);
    } catch (error) {
      const apiError = toApiError(error);
      if (apiError.code === 'internal') deps.onError?.(error);
      return errorResponse(apiError);
    }
  };
}
