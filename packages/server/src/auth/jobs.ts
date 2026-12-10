/**
 * Sign-in's hourly job (docs/sign-in-providers.md §4.3-4.5, D-180, D-186), registered with the `jobs`
 * function's runner:
 *
 * - sign_in.apple_revocations: the Apple refresh tokens deleted accounts left (`apple_token`
 *   follow-ups, subject `<owner id> <client id> <envelope>`). A row is acted on only once the auth
 *   user is confirmed gone; while the user still exists it is skipped (a deletion that stopped half
 *   way must never revoke a live account's sign-in). The envelope is opened with the functions'
 *   private keys for that owner and client id, and the token revoked at Apple with a client secret
 *   for that client id. `200` or invalid_grant ends it; anything else is retried with the shared
 *   follow-up rules (jobs/followups.ts: 1, 2, 4, 8, 16 hours, then daily; given up after 7 days, kept
 *   and counted by the admin panel).
 *
 * Counts only, never an id or a token. Skipped where the function has no Sign in with Apple key or no
 * seal keys.
 */
import type { Job, JobContext, JobResult } from '../jobs/runner.ts';
import { errorCode } from '../jobs/runner.ts';
import { followupNotYet } from '../jobs/followups.ts';
import { isUuid } from '../platform/validate.ts';
import type { ClaimedFollowup } from '../system.ts';
import {
  authUserExists,
  claimDeletionFollowups,
  finishDeletionFollowup,
  giveUpDeletionFollowup,
} from '../system.ts';
import { AppleError, isAppleAborted } from './apple.ts';
import type { AppleSignInPort } from './apple.ts';
import { isAppleClientId, open } from './apple-seal.ts';

/** Tokens revoked per run: each is one call to Apple, inside the job's 30-second budget. */
export const APPLE_REVOCATIONS_PER_RUN = 50;

const KIND = 'apple_token';
const NOT_CONFIGURED: JobResult = { outcome: 'skipped', counts: {}, error: 'not_configured' };

/** A kept token as its follow-up names it. */
export interface AppleTokenFollowup {
  ownerId: string;
  clientId: string;
  envelope: string;
}

/**
 * The follow-up's parts (nett.queue_apple_token_followups writes `<owner id> <client id> <envelope>`),
 * or null when the subject is not in that shape. The envelope is checked when it is opened.
 */
export function parseAppleFollowup(subject: string): AppleTokenFollowup | null {
  const parts = subject.split(' ');
  if (parts.length !== 3) return null;
  const [ownerId = '', clientId = '', envelope = ''] = parts;
  if (!isUuid(ownerId) || !isAppleClientId(clientId) || envelope === '') return null;
  return { ownerId: ownerId.toLowerCase(), clientId, envelope };
}

export interface SignInJobsDeps {
  /** Apple's REST API with the Sign in with Apple key; null where the function has no key. */
  apple: AppleSignInPort | null;
  /** The private keys that open sealed tokens, by key id; null where the function has none. */
  sealKeys: Readonly<Record<string, JsonWebKey>> | null;
}

type RevocationOutcome =
  | 'revoked'
  | 'already_gone'
  | 'skipped'
  | 'failed'
  | 'given_up'
  | 'rate_limited'
  | 'stopped';

function isRateLimited(error: unknown): boolean {
  return error instanceof AppleError && error.status === 429;
}

/** The kept token, opened for its owner and client id, or why it would not open (a code). */
async function opened(
  token: AppleTokenFollowup,
  sealKeys: Readonly<Record<string, JsonWebKey>>,
): Promise<{ refreshToken: string } | { code: string }> {
  try {
    const context = { ownerId: token.ownerId, clientId: token.clientId };
    return { refreshToken: await open(token.envelope, context, sealKeys) };
  } catch (error) {
    return { code: errorCode(error) };
  }
}

/** Apple's answer to the revocation, or the error it ended in. */
async function revokedAtApple(
  ctx: JobContext,
  apple: AppleSignInPort,
  clientId: string,
  refreshToken: string,
): Promise<{ answer: 'revoked' | 'gone' } | { error: unknown }> {
  try {
    return { answer: await apple.revokeRefreshToken({ clientId, refreshToken }, { signal: ctx.signal }) };
  } catch (error) {
    return { error };
  }
}

async function revokeOne(
  ctx: JobContext,
  apple: AppleSignInPort,
  sealKeys: Readonly<Record<string, JsonWebKey>>,
  row: ClaimedFollowup,
): Promise<RevocationOutcome> {
  const token = parseAppleFollowup(row.subject);
  if (token === null) {
    // Nothing could ever revoke it: kept for an operator at once, never retried.
    const followup = { kind: KIND, subject: row.subject, createdAt: row.createdAt } as const;
    await giveUpDeletionFollowup(ctx.sql, followup, ctx.now, 'malformed_subject');
    return 'given_up';
  }
  // Only once the account is confirmed gone: a deletion that stopped half way leaves a live person.
  if (await authUserExists(ctx.sql, token.ownerId)) return followupNotYet(ctx, KIND, row, null);
  const sealed = await opened(token, sealKeys);
  // A missing key can be added to the functions: retried like any failure, given up after 7 days.
  if ('code' in sealed) return followupNotYet(ctx, KIND, row, { code: sealed.code });
  const result = await revokedAtApple(ctx, apple, token.clientId, sealed.refreshToken);
  if ('error' in result) {
    // The job's budget ran out mid-call: leave the row leased; it is due again when the lease ends.
    if (isAppleAborted(result.error)) return 'stopped';
    const outcome = await followupNotYet(ctx, KIND, row, { code: errorCode(result.error) });
    return isRateLimited(result.error) && outcome === 'failed' ? 'rate_limited' : outcome;
  }
  await finishDeletionFollowup(ctx.sql, KIND, row.subject);
  return result.answer === 'revoked' ? 'revoked' : 'already_gone';
}

async function appleRevocations(
  ctx: JobContext,
  apple: AppleSignInPort,
  sealKeys: Readonly<Record<string, JsonWebKey>>,
): Promise<JobResult> {
  const rows = await claimDeletionFollowups(ctx.sql, KIND, ctx.now, APPLE_REVOCATIONS_PER_RUN);
  const counts = { claimed: rows.length, revoked: 0, already_gone: 0, skipped: 0, failed: 0, given_up: 0 };
  // A claimed row left untouched (out of time, rate limited) is due again when its lease ends.
  for (const row of rows) {
    if (!ctx.hasTime()) break;
    // oxlint-disable-next-line no-await-in-loop -- one token at a time, inside the budget
    const outcome = await revokeOne(ctx, apple, sealKeys, row);
    if (outcome === 'stopped') break;
    if (outcome === 'rate_limited') {
      counts.failed += 1;
      break;
    }
    counts[outcome] += 1;
  }
  return { counts };
}

/** Sign-in's jobs for the runner. Without the Apple key or the seal keys the job is skipped. */
export function signInJobs(deps: SignInJobsDeps): Job[] {
  const { apple, sealKeys } = deps;
  return [
    {
      name: 'sign_in.apple_revocations',
      run: async (ctx) =>
        apple === null || sealKeys === null ? NOT_CONFIGURED : appleRevocations(ctx, apple, sealKeys),
    },
  ];
}
