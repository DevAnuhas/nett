/**
 * The app API's error envelope (docs/ios/ARCHITECTURE.md §4.1):
 *   { "error": { "code": string, "message": string } }
 * with one HTTP status per code. Use-case failures (NettError, Postgres errors) are mapped here;
 * anything unknown is `internal` with a generic message, never internals.
 */
import type { z } from 'zod';
import type { ProposalConflict } from '@nett/server/contracts-ai.ts';
import { aiUnavailableReason, feedDuplicateDetail, NettError } from '@nett/server/errors.ts';
import type { AiUnavailableReason } from '@nett/server/errors.ts';
import { json } from '@nett/server/platform/http.ts';
import { PdfReaderUnavailableError } from '@nett/server/platform/statement-files-client.ts';

export const API_ERROR_STATUS = {
  invalid_input: 400,
  unauthorized: 401,
  permission_denied: 403,
  not_found: 404,
  method_not_allowed: 405,
  conflict: 409,
  ai_unavailable: 409,
  payload_too_large: 413,
  unsupported: 422,
  rate_limited: 429,
  internal: 500,
  /**
   * Always sent with Retry-After: Auth's key set or the session check could not answer (the token
   * was checked neither way), Auth could not mint the demo's sign-in, or the PDF function could not
   * be reached (nothing was stored).
   */
  unavailable: 503,
} as const;

export type ApiErrorCode = keyof typeof API_ERROR_STATUS;

export interface ApiError {
  code: ApiErrorCode;
  message: string;
  /** Seconds until a refused call can succeed (429): sent as `Retry-After`. */
  retryAfter?: number;
  reason?: AiUnavailableReason;
  refusal?: ApiRefusal;
  /** With `bank_feed_duplicate`: the existing payments the entry may duplicate (D-128). */
  transactionIds?: string[];
}

/** A conflict's named refusal: a proposal's or Undo's, or a likely bank feed duplicate (D-128). */
export type ApiRefusal = ProposalConflict | 'bank_feed_duplicate';

export const UNAVAILABLE_MESSAGE = 'Nett could not check your sign-in just now. Try again in a few seconds.';

export const INTERNAL_MESSAGE = 'Something went wrong in Nett. Try again later.';

/** The PDF function could not be reached or answered wrongly: nothing was stored. */
export const PDF_READER_UNAVAILABLE_MESSAGE = 'Nett couldn’t open PDFs just now. Try again in a minute.';

/** How long the app waits before sending a PDF again when the PDF function was unavailable. */
export const PDF_READER_RETRY_AFTER_SECONDS = 30;

/** A failure the router or a parser raises before any use-case runs. */
export class AppApiError extends Error {
  readonly code: ApiErrorCode;
  /** Seconds until the call can succeed (a 429's `Retry-After`). */
  readonly retryAfter: number | undefined;
  constructor(code: ApiErrorCode, message: string, opts: { retryAfter?: number } = {}) {
    super(message);
    this.name = 'AppApiError';
    this.code = code;
    this.retryAfter = opts.retryAfter;
  }
}

export function errorResponse(error: ApiError, headers: Record<string, string> = {}): Response {
  const retry: Record<string, string> =
    error.retryAfter === undefined ? {} : { 'retry-after': String(error.retryAfter) };
  const { retryAfter: _retryAfter, ...body } = error;
  return json({ error: body }, API_ERROR_STATUS[error.code], {
    ...retry,
    ...headers,
  });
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
  ai_unavailable: 'ai_unavailable',
};

/**
 * The wait a use-case's refusal gives (`detail.retryAfter`, whole seconds; Start over's limit in
 * workspace.resetWorkspace), for the response's Retry-After. Anything else gives none.
 */
function nettRetryAfter(error: NettError): { retryAfter?: number } {
  const wait = error.detail?.retryAfter;
  return typeof wait === 'number' && Number.isSafeInteger(wait) && wait > 0 ? { retryAfter: wait } : {};
}

/**
 * What the client is told about a failure. NettError messages are written for people and pass
 * through (except not_implemented), with the wait a refusal gives; database refusals get plain
 * wording; anything else is internal.
 */
const PROPOSAL_CONFLICTS: readonly ProposalConflict[] = [
  'moved_on',
  'follow_up_pending',
  'stale',
  'confirmed',
  'not_confirmed',
  'undone',
  'nothing_to_remember',
  'already_remembered',
  'statement',
  'bank_message',
  'linked',
  'counted_since',
  'changed',
  'already_void',
];

export function toApiError(error: unknown): ApiError {
  if (error instanceof PdfReaderUnavailableError) {
    return {
      code: 'unavailable',
      message: PDF_READER_UNAVAILABLE_MESSAGE,
      retryAfter: PDF_READER_RETRY_AFTER_SECONDS,
    };
  }
  if (error instanceof AppApiError) {
    const retry = error.retryAfter === undefined ? {} : { retryAfter: error.retryAfter };
    return { code: error.code, message: error.message, ...retry };
  }
  if (error instanceof NettError) {
    const code = NETT_CODES[error.code];
    if (code === 'internal') return { code, message: INTERNAL_MESSAGE };
    if (code === 'ai_unavailable') {
      return { code, message: error.message, reason: aiUnavailableReason(error) ?? 'outage' };
    }
    // A likely bank feed duplicate: added fields only, so an app that knows neither shows the message.
    const duplicate = feedDuplicateDetail(error);
    if (duplicate !== null) return { code, message: error.message, ...duplicate };
    const refusal =
      code === 'conflict' ? PROPOSAL_CONFLICTS.find((item) => item === error.detail?.refusal) : undefined;
    return {
      code,
      message: error.message,
      ...nettRetryAfter(error),
      ...(refusal === undefined ? {} : { refusal }),
    };
  }
  const state = sqlState(error);
  if (state === '42501' || state === '25006') {
    return { code: 'permission_denied', message: 'This is not allowed for your account.' };
  }
  if (state === '23505') {
    return { code: 'conflict', message: 'This already exists.' };
  }
  if (state?.startsWith('23') === true) {
    return { code: 'invalid_input', message: 'Nett refused this change: it would break a ledger rule.' };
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
