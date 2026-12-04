/**
 * The app API's error envelope (docs/ios/ARCHITECTURE.md §4.1):
 *   { "error": { "code": string, "message": string } }
 * with one HTTP status per code. Use-case failures (NettError, Postgres errors) are mapped here;
 * anything unknown is `internal` with a generic message, never internals.
 */
import type { z } from 'zod';
import { NettError } from '@nett/server/errors.ts';
import { json } from '@nett/server/platform/http.ts';

export const API_ERROR_STATUS = {
  invalid_input: 400,
  unauthorized: 401,
  permission_denied: 403,
  not_found: 404,
  method_not_allowed: 405,
  conflict: 409,
  payload_too_large: 413,
  unsupported: 422,
  rate_limited: 429,
  internal: 500,
  /** Auth's key set could not be read: the token was checked neither way (sent with Retry-After). */
  unavailable: 503,
} as const;

export type ApiErrorCode = keyof typeof API_ERROR_STATUS;

export interface ApiError {
  code: ApiErrorCode;
  message: string;
}

export const UNAVAILABLE_MESSAGE = 'Nett could not check your sign-in just now. Try again in a few seconds.';

export const INTERNAL_MESSAGE = 'Something went wrong in nett. Try again later.';

/** A failure the router or a parser raises before any use-case runs. */
export class AppApiError extends Error {
  readonly code: ApiErrorCode;
  constructor(code: ApiErrorCode, message: string) {
    super(message);
    this.name = 'AppApiError';
    this.code = code;
  }
}

export function errorResponse(error: ApiError, headers: Record<string, string> = {}): Response {
  return json({ error: { code: error.code, message: error.message } }, API_ERROR_STATUS[error.code], headers);
}

/** Postgres SQLSTATE of a thrown value, if any. */
export function sqlState(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null;
  const code: unknown = Reflect.get(error, 'code');
  return typeof code === 'string' && /^[0-9A-Z]{5}$/u.test(code) ? code : null;
}

const NETT_CODES: Record<NettError['code'], ApiErrorCode> = {
  not_found: 'not_found',
  invalid_input: 'invalid_input',
  permission_denied: 'permission_denied',
  conflict: 'conflict',
  unsupported: 'unsupported',
  rate_limited: 'rate_limited',
  not_implemented: 'internal',
};

/**
 * What the client is told about a failure. NettError messages are written for people and pass
 * through (except not_implemented); database refusals get plain wording; anything else is internal.
 */
export function toApiError(error: unknown): ApiError {
  if (error instanceof AppApiError) return { code: error.code, message: error.message };
  if (error instanceof NettError) {
    const code = NETT_CODES[error.code];
    return { code, message: code === 'internal' ? INTERNAL_MESSAGE : error.message };
  }
  const state = sqlState(error);
  if (state === '42501' || state === '25006') {
    return { code: 'permission_denied', message: 'This is not allowed for your account.' };
  }
  if (state === '23505') {
    return { code: 'conflict', message: 'This already exists.' };
  }
  if (state?.startsWith('23') === true) {
    return { code: 'invalid_input', message: 'nett refused this change: it would break a ledger rule.' };
  }
  return { code: 'internal', message: INTERNAL_MESSAGE };
}

/** One readable line from zod issues: `amount.minor: Too small; description: Required`. */
export function issuesMessage(issues: readonly z.core.$ZodIssue[]): string {
  const parts = issues.slice(0, 5).map((issue) => {
    const where = issue.path.length === 0 ? 'body' : issue.path.map(String).join('.');
    return `${where}: ${issue.message}`;
  });
  return `Invalid input. ${parts.join('; ')}`;
}

/** Parses `value` with `schema` or throws invalid_input with the issues in words. */
export function parseWith<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new AppApiError('invalid_input', issuesMessage(parsed.error.issues));
  return parsed.data;
}
