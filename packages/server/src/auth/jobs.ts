/**
 * Sign-in's hourly job (docs/sign-in-providers.md §4.3-4.5, D-180, D-186), registered with the `jobs`
 * function's runner:
 *
 * - sign_in.apple_revocations: the Apple refresh tokens deleted accounts left (`apple_token`
 *   follow-ups, subject `<owner id> <client id> <envelope>`). A row is acted on only once the auth
 *   user is confirmed gone; while the user still exists it is skipped (a deletion that stopped half
 *   way must never revoke a live account's sign-in). The envelope is opened with the functions'
 *   private keys for that owner and client id, and the token revoked at Apple with a client secret
 *   for that client id. `200` ends it. Given up at once, kept for an operator, because no retry
 *   could revoke them: Apple's invalid_grant (a mismatched client id or an invalid token), and an
 *   unreadable subject (not the queue's shape, a client id that is not one of Nett's, an envelope
 *   out of shape or of a version this code does not read). Apple's 429 and invalid_client, and a
 *   Sign in with Apple key that cannot sign, stop the run at the first row: every other row would
 *   fail the same way. Anything else is retried with the shared follow-up rules (jobs/followups.ts:
 *   1, 2, 4, 8, 16 hours, then daily; given up after 7 days, kept and counted by the admin panel).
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
import { AppleError, isAppleAborted, isNettAppleClientId } from './apple.ts';
import type { AppleSignInPort } from './apple.ts';
import { SealError, open } from './apple-seal.ts';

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
 * or null when the subject is not in that shape or names a client id that is not one of Nett's. The
 * envelope is checked when it is opened.
 */
export function parseAppleFollowup(subject: string): AppleTokenFollowup | null {
  const parts = subject.split(' ');
  if (parts.length !== 3) return null;
  const [ownerId = '', clientId = '', envelope = ''] = parts;
  if (!isUuid(ownerId) || !isNettAppleClientId(clientId) || envelope === '') return null;
  return { ownerId: ownerId.toLowerCase(), clientId, envelope };
}

export interface SignInJobsDeps {
  /** Apple's REST API with the Sign in with Apple key; null where the function has no key. */
  apple: AppleSignInPort | null;
  /** The private keys that open sealed tokens, by key id; null where the function has none. */
  sealKeys: Readonly<Record<string, JsonWebKey>> | null;
}

/**
 * `halted`: a failure every other row would meet too (counted on this row only), so the run stops.
 * `stopped`: the job's own budget ran out mid-call (nothing counted).
 */
type RevocationOutcome = 'revoked' | 'skipped' | 'failed' | 'given_up' | 'halted' | 'stopped';

/** The give-up code for a subject no retry could ever revoke. */
const UNREADABLE = 'unreadable_subject';

/**
 * A failure that is not this row's: Apple limiting the rate, Apple refusing the client
 * (invalid_client), or a Sign in with Apple key that cannot sign. Trying the other rows now would
 * only count a failure against each.
 */
function haltsTheRun(error: unknown): boolean {
  if (!(error instanceof AppleError)) return false;
  return error.status === 429 || error.appleError === 'invalid_client' || error.failure === 'bad_key';
}

/**
 * The kept token, opened for its owner and client id; `unreadable` for an envelope out of shape or
 * of a version this code does not read (no key could open it); or why it would not open yet (a
 * code: a missing or wrong key can be fixed in the functions).
 */
async function opened(
  token: AppleTokenFollowup,
  sealKeys: Readonly<Record<string, JsonWebKey>>,
): Promise<{ refreshToken: string } | { code: string } | 'unreadable'> {
  try {
    const context = { ownerId: token.ownerId, clientId: token.clientId };
    return { refreshToken: await open(token.envelope, context, sealKeys) };
  } catch (error) {
    const unreadable =
      error instanceof SealError && (error.code === 'malformed' || error.code === 'unsupported_version');
    return unreadable ? 'unreadable' : { code: errorCode(error) };
  }
}

/** Null once Apple revoked the token, or the error the revocation ended in. */
async function revokedAtApple(
  ctx: JobContext,
  apple: AppleSignInPort,
  clientId: string,
  refreshToken: string,
): Promise<{ error: unknown } | null> {
  try {
    await apple.revokeRefreshToken({ clientId, refreshToken }, { signal: ctx.signal });
    return null;
  } catch (error) {
    return { error };
  }
}

/** Kept for an operator at once with `code`, never retried: no retry could revoke it. */
async function giveUpNow(ctx: JobContext, row: ClaimedFollowup, code: string): Promise<'given_up'> {
  const followup = { kind: KIND, subject: row.subject, createdAt: row.createdAt } as const;
  await giveUpDeletionFollowup(ctx.sql, followup, ctx.now, code);
  return 'given_up';
}

/** Apple's `invalid_grant`: a mismatched client id or an invalid token, which no retry fixes. */
function isInvalidGrant(error: unknown): boolean {
  return error instanceof AppleError && error.appleError === 'invalid_grant';
}

async function revokeOne(
  ctx: JobContext,
  apple: AppleSignInPort,
  sealKeys: Readonly<Record<string, JsonWebKey>>,
  row: ClaimedFollowup,
): Promise<RevocationOutcome> {
  const token = parseAppleFollowup(row.subject);
  if (token === null) return giveUpNow(ctx, row, UNREADABLE);
  // Only once the account is confirmed gone: a deletion that stopped half way leaves a live person.
  if (await authUserExists(ctx.sql, token.ownerId)) return followupNotYet(ctx, KIND, row, null);
  const sealed = await opened(token, sealKeys);
  if (sealed === 'unreadable') return giveUpNow(ctx, row, UNREADABLE);
  // A missing key can be added to the functions: retried like any failure, given up after 7 days.
  if ('code' in sealed) return followupNotYet(ctx, KIND, row, { code: sealed.code });
  const failure = await revokedAtApple(ctx, apple, token.clientId, sealed.refreshToken);
  if (failure !== null) {
    // The job's budget ran out mid-call: leave the row leased; it is due again when the lease ends.
    if (isAppleAborted(failure.error)) return 'stopped';
    if (isInvalidGrant(failure.error)) return giveUpNow(ctx, row, errorCode(failure.error));
    const outcome = await followupNotYet(ctx, KIND, row, { code: errorCode(failure.error) });
    return haltsTheRun(failure.error) && outcome === 'failed' ? 'halted' : outcome;
  }
  await finishDeletionFollowup(ctx.sql, KIND, row.subject);
  return 'revoked';
}

async function appleRevocations(
  ctx: JobContext,
  apple: AppleSignInPort,
  sealKeys: Readonly<Record<string, JsonWebKey>>,
): Promise<JobResult> {
  const rows = await claimDeletionFollowups(ctx.sql, KIND, ctx.now, APPLE_REVOCATIONS_PER_RUN);
  const counts = { claimed: rows.length, revoked: 0, skipped: 0, failed: 0, given_up: 0 };
  // A claimed row left untouched (out of time, a halted run) is due again when its lease ends.
  for (const row of rows) {
    if (!ctx.hasTime()) break;
    // oxlint-disable-next-line no-await-in-loop -- one token at a time, inside the budget
    const outcome = await revokeOne(ctx, apple, sealKeys, row);
    if (outcome === 'stopped') break;
    if (outcome === 'halted') {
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
