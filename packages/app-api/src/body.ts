/**
 * Reading a request body as the app API takes it (docs/ios/API.md, Bodies): the declared length
 * checked before any work, then a JSON object of at most the route's limit, ids lower-cased.
 */
import {
  BodyTooLargeError,
  isJsonContentType,
  parseJsonBytes,
  readBodyLimited,
} from '@nett/server/platform/http.ts';
import { AppApiError } from './errors.ts';
import { lowerCaseIds } from './ids.ts';
import { APP_LIMITS } from './limits.ts';
import type { Route } from './routes.ts';

/** The most bytes a route's body may have (declared and read). */
export function bodyLimit(route: Route): number {
  return route.body === 'file' ? APP_LIMITS.maxFileBodyBytes : APP_LIMITS.maxJsonBodyBytes;
}

/** The declared Content-Length, or null when absent or not a number. */
export function declaredLength(req: Request): number | null {
  const header = req.headers.get('content-length');
  if (header === null) return null;
  const n = Number(header);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** The JSON object body of a route that takes one. */
export async function readJsonBody(req: Request, route: Route): Promise<unknown> {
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

/** What a route that takes no body says to one. It never repeats what was sent. */
export const NO_BODY_MESSAGE = 'Send no body.';

/**
 * Refuses any body, declared or streamed without a length, with 400: what a `public` route does
 * before it runs (a body there is a client error whatever its size, so never a 413).
 */
export async function refuseAnyBody(req: Request): Promise<void> {
  await readBodyLimited(req, 0).catch((error: unknown) => {
    if (error instanceof BodyTooLargeError) throw new AppApiError('invalid_input', NO_BODY_MESSAGE);
    throw new AppApiError('invalid_input', 'The body could not be read.');
  });
}

/** What a too-large body is told. */
export function tooLarge(route: Route): string {
  return route.body === 'file' ? 'The file is too large (at most 5 MB).' : 'The request body is too large.';
}
