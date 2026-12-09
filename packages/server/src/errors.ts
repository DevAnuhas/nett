/** Typed errors use-cases throw. Adapters (web, MCP, ingest) map them to responses. */
export type NettErrorCode =
  | 'not_found'
  | 'invalid_input'
  | 'permission_denied' // e.g. read-scoped token attempting a write, demo workspace restrictions
  | 'conflict' // e.g. question already answered
  | 'unsupported' // e.g. statement format not recognised
  | 'rate_limited'
  | 'not_implemented'
  | 'ai_unavailable'; // the AI could not answer: `detail.reason` says why (docs/ai.md §9)

export class NettError extends Error {
  readonly code: NettErrorCode;
  readonly detail?: Record<string, unknown>;
  constructor(code: NettErrorCode, message: string, detail?: Record<string, unknown>) {
    super(message);
    this.name = 'NettError';
    this.code = code;
    this.detail = detail;
  }
}

export const notImplemented = (fn: string): never => {
  throw new NettError('not_implemented', `${fn} is not implemented yet`);
};

/** For stubs: a rejected promise, so callers see the same failure mode as a real async use-case. */
export async function notImplementedAsync(fn: string): Promise<never> {
  throw new NettError('not_implemented', `${fn} is not implemented yet`);
}

/**
 * Why the AI could not answer (docs/ai.md §9, D-117). Every caller falls back to a question, never
 * to a silent default:
 * - off: the person's switch is off, Nett's global switch is off, the person has not seen the
 *   current disclosure, or the account is the demo workspace (until the owner decides otherwise);
 * - cap: Nett's daily AI spend cap was reached (the admin panel's cap switched AI off);
 * - outage: OpenAI answered with an error, or could not be reached;
 * - timeout: OpenAI did not answer in time.
 * May gain values: a client shows the message of a reason it doesn't know.
 */
export const AI_UNAVAILABLE_REASONS = ['off', 'cap', 'outage', 'timeout'] as const;
export type AiUnavailableReason = (typeof AI_UNAVAILABLE_REASONS)[number];

/**
 * What each reason says to the person (the app API sends it as the error's message). Draft wording
 * for the owner. `cap` says no more than `outage` would: Nett's spending is not the person's concern.
 */
const AI_UNAVAILABLE_MESSAGES: Readonly<Record<AiUnavailableReason, string>> = {
  off: 'AI is off, so Nett can’t work this out from your words. Choose an answer instead.',
  cap: 'AI isn’t available right now. Choose an answer instead.',
  outage: 'Nett couldn’t reach its AI just now. Choose an answer instead, or try again later.',
  timeout: 'Working it out took too long. Choose an answer instead, or try again.',
};

/** The one way to raise `ai_unavailable`, so the reason always travels in `detail.reason`. */
export function aiUnavailable(reason: AiUnavailableReason): NettError {
  return new NettError('ai_unavailable', AI_UNAVAILABLE_MESSAGES[reason], { reason });
}

function isAiUnavailableReason(value: unknown): value is AiUnavailableReason {
  return AI_UNAVAILABLE_REASONS.some((reason) => reason === value);
}

/** The reason an `ai_unavailable` error carries; null for any other error or a malformed detail. */
export function aiUnavailableReason(error: unknown): AiUnavailableReason | null {
  if (!(error instanceof NettError) || error.code !== 'ai_unavailable') return null;
  const reason = error.detail?.reason;
  return isAiUnavailableReason(reason) ? reason : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

/**
 * A likely bank feed duplicate on the wire (D-128): its refusal and the existing payments' ids, and
 * nothing else of the detail. Null for any other error. The App API and MCP both send it.
 */
export function feedDuplicateDetail(
  error: NettError,
): { refusal: 'bank_feed_duplicate'; transactionIds: string[] } | null {
  if (error.code !== 'conflict' || error.detail?.refusal !== 'bank_feed_duplicate') return null;
  const ids: unknown = error.detail.transactionIds;
  const transactionIds = Array.isArray(ids)
    ? ids.filter((id): id is string => typeof id === 'string' && UUID.test(id))
    : [];
  return { refusal: 'bank_feed_duplicate', transactionIds };
}
