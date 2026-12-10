/**
 * Sign-in's hourly job (auth/jobs.ts, docs/sign-in-providers.md §4.3-4.5, D-180, D-186): Apple
 * tokens deleted accounts left are opened and revoked only once the auth user is confirmed gone,
 * with the shared follow-up rules (retry with a growing wait, give up after 7 days, kept for an
 * operator).
 *
 * Isolation: every follow-up here is queued in 2002 and every run's clock is in 2002, a year no other
 * file uses (billing's jobs use 2001, the queue's own tests 1999, real rows now), so a claim here
 * only ever sees this file's rows. Tests in one file run one at a time; each removes its rows when it
 * ends. Every key is made for the test; every token is synthetic; Apple is a fake.
 */
import { describe, expect, it, onTestFinished } from 'vitest';
import { AppleError } from '../../../src/auth/apple.ts';
import { keepAppleRefreshToken } from '../../../src/auth/apple-tokens.ts';
import { signInJobs } from '../../../src/auth/jobs.ts';
import type { SignInJobsDeps } from '../../../src/auth/jobs.ts';
import { FOLLOWUP_GIVE_UP_AFTER_MS } from '../../../src/jobs/followups.ts';
import { queueAppleTokenFollowups, queueDeletionFollowup } from '../../../src/system.ts';
import { fakeApple } from '../../support/apple-fake.ts';
import { createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { APP, WEB, cleanUp, followupsOf, refreshToken, testSealKey } from './kit.ts';
import type { TestSealKey } from './kit.ts';

const ERA = new Date('2002-03-01T00:00:00.000Z');
const HOUR = 3_600_000;

function at(ms: number): Date {
  return new Date(ERA.getTime() + ms);
}

interface Run {
  outcome: string;
  counts: Record<string, number>;
}

/** Runs the job at `now`, directly (the runner has its own tests). */
async function runJob(deps: SignInJobsDeps, now: Date, opts: { hasTime?: () => boolean } = {}): Promise<Run> {
  const [job] = signInJobs(deps);
  if (job === undefined) throw new Error('no job');
  const result = await job.run({
    sql: testSql(),
    now,
    currentTime: () => now,
    hasTime: opts.hasTime ?? (() => true),
    signal: new AbortController().signal,
  });
  return { outcome: result.outcome ?? 'ok', counts: result.counts };
}

interface Kept {
  user: TestUser;
  /** The refresh tokens kept, by client id. */
  tokens: Record<string, string>;
}

/**
 * A person who kept a token for each client id, queued for revocation at `queuedAt` (as their
 * deletion does), and whose auth user is then deleted unless `stays`. Cleaned up when the test ends.
 */
async function deleted(
  key: TestSealKey,
  label: string,
  opts: { clients?: readonly string[]; queuedAt?: Date; stays?: boolean } = {},
): Promise<Kept> {
  const user = await createTestUser(label);
  onTestFinished(async () => cleanUp([user]));
  const tokens: Record<string, string> = {};
  for (const clientId of opts.clients ?? [APP]) {
    const token = refreshToken();
    tokens[clientId] = token;
    // oxlint-disable-next-line no-await-in-loop -- one token per client id, in order
    await keepAppleRefreshToken(
      testSql(),
      { ownerId: user.userId, clientId, refreshToken: token },
      { sealKey: key.publicKey },
    );
  }
  await queueAppleTokenFollowups(testSql(), user.userId, opts.queuedAt ?? at(0));
  if (opts.stays !== true) await deleteTestUsers(user);
  return { user, tokens };
}

describe('sign_in.apple_revocations', () => {
  it('revokes each token of an account confirmed gone with its own client id, and removes the rows', async () => {
    const key = await testSealKey();
    const apple = fakeApple();
    const { user, tokens } = await deleted(key, 'apple-job-revoke', { clients: [APP, WEB] });
    const run = await runJob({ apple, sealKeys: key.privateKeys }, at(HOUR));
    expect(run).toStrictEqual({
      outcome: 'ok',
      counts: { claimed: 2, revoked: 2, skipped: 0, failed: 0, given_up: 0 },
    });
    expect(apple.revokes).toStrictEqual([
      { clientId: APP, token: tokens[APP] },
      { clientId: WEB, token: tokens[WEB] },
    ]);
    await expect(followupsOf(user.userId)).resolves.toStrictEqual([]);
  });

  it('gives a token Apple refuses with invalid_grant up at once, keeping the row for an operator', async () => {
    const key = await testSealKey();
    const apple = fakeApple();
    const { user, tokens } = await deleted(key, 'apple-job-invalid-grant');
    apple.answerRevoke(
      String(tokens[APP]),
      new AppleError('rejected', { status: 400, appleError: 'invalid_grant' }),
    );
    const run = await runJob({ apple, sealKeys: key.privateKeys }, at(HOUR));
    expect(run.counts).toMatchObject({ claimed: 1, revoked: 0, failed: 0, given_up: 1 });
    await expect(followupsOf(user.userId)).resolves.toMatchObject([
      { attempts: 0, given_up_at: at(HOUR), last_error: 'apple_invalid_grant' },
    ]);
  });

  it('skips a person who still exists (a deletion that stopped half way), without counting a failure', async () => {
    const key = await testSealKey();
    const apple = fakeApple();
    const { user } = await deleted(key, 'apple-job-present', { stays: true });
    const run = await runJob({ apple, sealKeys: key.privateKeys }, at(HOUR));
    expect({ counts: run.counts, revokes: apple.revokes }).toStrictEqual({
      counts: { claimed: 1, revoked: 0, skipped: 1, failed: 0, given_up: 0 },
      revokes: [],
    });
    await expect(followupsOf(user.userId)).resolves.toMatchObject([
      { attempts: 0, next_attempt_at: at(2 * HOUR), last_error: null, given_up_at: null },
    ]);
  });

  it('gives up a person still there after 7 days (the deletion was abandoned), never revoking', async () => {
    const key = await testSealKey();
    const apple = fakeApple();
    const { user } = await deleted(key, 'apple-job-abandoned', { stays: true });
    const run = await runJob({ apple, sealKeys: key.privateKeys }, at(FOLLOWUP_GIVE_UP_AFTER_MS));
    expect({ counts: run.counts, revokes: apple.revokes }).toMatchObject({
      counts: { given_up: 1 },
      revokes: [],
    });
    await expect(followupsOf(user.userId)).resolves.toMatchObject([
      { given_up_at: at(FOLLOWUP_GIVE_UP_AFTER_MS), last_error: 'user_present' },
    ]);
  });

  it('retries a failure later, with its code, waiting longer each time', async () => {
    const key = await testSealKey();
    const apple = fakeApple();
    const { user, tokens } = await deleted(key, 'apple-job-retry');
    apple.answerRevoke(
      String(tokens[APP]),
      new AppleError('rejected', { status: 400, appleError: 'invalid_client' }),
    );
    const first = await runJob({ apple, sealKeys: key.privateKeys }, at(HOUR));
    const afterFirst = await followupsOf(user.userId);
    const second = await runJob({ apple, sealKeys: key.privateKeys }, at(2 * HOUR));
    const afterSecond = await followupsOf(user.userId);
    expect([first.counts.failed, second.counts.failed]).toStrictEqual([1, 1]);
    expect([afterFirst, afterSecond]).toMatchObject([
      [{ attempts: 1, next_attempt_at: at(2 * HOUR), last_error: 'apple_invalid_client' }],
      [{ attempts: 2, next_attempt_at: at(4 * HOUR), last_error: 'apple_invalid_client' }],
    ]);
  });

  it('gives up after 7 days without success, keeping the row and its last error for an operator', async () => {
    const key = await testSealKey();
    const apple = fakeApple();
    const { user, tokens } = await deleted(key, 'apple-job-give-up');
    apple.answerRevoke(String(tokens[APP]), new AppleError('http', { status: 503 }));
    await runJob({ apple, sealKeys: key.privateKeys }, at(HOUR));
    const run = await runJob({ apple, sealKeys: key.privateKeys }, at(FOLLOWUP_GIVE_UP_AFTER_MS));
    expect(run.counts).toMatchObject({ given_up: 1 });
    await expect(followupsOf(user.userId)).resolves.toMatchObject([
      { attempts: 1, given_up_at: at(FOLLOWUP_GIVE_UP_AFTER_MS), last_error: 'http_503' },
    ]);
  });

  it('retries a token the functions cannot open yet (its key is missing), and revokes once the key is there', async () => {
    const key = await testSealKey();
    const other = await testSealKey();
    const apple = fakeApple();
    const { user, tokens } = await deleted(key, 'apple-job-no-key');
    const without = await runJob({ apple, sealKeys: other.privateKeys }, at(HOUR));
    const afterWithout = await followupsOf(user.userId);
    const withKey = await runJob(
      { apple, sealKeys: { ...other.privateKeys, ...key.privateKeys } },
      at(2 * HOUR),
    );
    expect({
      without: without.counts.failed,
      error: afterWithout[0]?.last_error,
      revokes: apple.revokes,
    }).toStrictEqual({
      without: 1,
      error: 'unknown_key',
      revokes: [{ clientId: APP, token: tokens[APP] }],
    });
    expect(withKey.counts).toMatchObject({ revoked: 1 });
  });

  it.each([
    ['not in the shape the queue writes', (owner: string) => `${owner} not a token`],
    [
      'for a client id that is not one of Nett’s',
      (owner: string) => `${owner} com.example.app v1.k1.AA.AA.AA`,
    ],
    ['with an envelope out of shape', (owner: string) => `${owner} ${APP} v1.k1.AA.AA.AA`],
    ['with an envelope of a version it does not read', (owner: string) => `${owner} ${APP} v2.k1.AA.AA.AA`],
  ])('gives up at once a follow-up %s: nothing could ever revoke it', async (_label, subjectFor) => {
    const key = await testSealKey();
    const apple = fakeApple();
    const owner = crypto.randomUUID();
    onTestFinished(async () => cleanUp([{ userId: owner, email: '' }]));
    await queueDeletionFollowup(testSql(), { kind: 'apple_token', subject: subjectFor(owner) }, at(0));
    const run = await runJob({ apple, sealKeys: key.privateKeys }, at(HOUR));
    expect({ counts: run.counts, revokes: apple.revokes }).toMatchObject({
      counts: { given_up: 1, failed: 0 },
      revokes: [],
    });
    await expect(followupsOf(owner)).resolves.toMatchObject([
      { attempts: 0, given_up_at: at(HOUR), last_error: 'unreadable_subject' },
    ]);
  });

  it.each([
    [
      'Apple says the client is not one (invalid_client)',
      new AppleError('rejected', { status: 401, appleError: 'invalid_client' }),
    ],
    ['the Sign in with Apple key cannot sign', new AppleError('bad_key')],
  ])('stops the run when %s, counting the try on the first row only', async (_label, refusal) => {
    const key = await testSealKey();
    const apple = fakeApple();
    const { user, tokens } = await deleted(key, 'apple-job-halt', { clients: [APP, WEB] });
    apple.answerRevoke(String(tokens[APP]), refusal);
    apple.answerRevoke(String(tokens[WEB]), refusal);
    const run = await runJob({ apple, sealKeys: key.privateKeys }, at(HOUR));
    const rows = await followupsOf(user.userId);
    expect({
      counts: run.counts,
      revokes: apple.revokes.length,
      attempts: rows.map((r) => r.attempts).toSorted((a, b) => a - b),
    }).toStrictEqual({
      counts: { claimed: 2, revoked: 0, skipped: 0, failed: 1, given_up: 0 },
      revokes: 1,
      attempts: [0, 1],
    });
  });

  it('stops at Apple’s rate limit, leaving the rest for the next hour', async () => {
    const key = await testSealKey();
    const apple = fakeApple();
    const { user, tokens } = await deleted(key, 'apple-job-429', { clients: [APP, WEB] });
    apple.answerRevoke(String(tokens[APP]), new AppleError('http', { status: 429 }));
    const run = await runJob({ apple, sealKeys: key.privateKeys }, at(HOUR));
    expect({ counts: run.counts, revokes: apple.revokes.length }).toStrictEqual({
      counts: { claimed: 2, revoked: 0, skipped: 0, failed: 1, given_up: 0 },
      revokes: 1,
    });
    await expect(followupsOf(user.userId)).resolves.toHaveLength(2);
  });

  it('stops at the job’s own budget without counting a failure, leaving the row as it was', async () => {
    const key = await testSealKey();
    const apple = fakeApple();
    const { user, tokens } = await deleted(key, 'apple-job-budget');
    apple.answerRevoke(String(tokens[APP]), new AppleError('aborted'));
    const run = await runJob({ apple, sealKeys: key.privateKeys }, at(HOUR));
    expect(run.counts).toStrictEqual({
      claimed: 1,
      revoked: 0,
      skipped: 0,
      failed: 0,
      given_up: 0,
    });
    // Leased by the claim for 15 minutes, then due again; no try counted.
    await expect(followupsOf(user.userId)).resolves.toMatchObject([
      { attempts: 0, last_error: null, next_attempt_at: at(HOUR + 15 * 60_000) },
    ]);
  });

  it('takes no more work once its time is up', async () => {
    const key = await testSealKey();
    const apple = fakeApple();
    const { user } = await deleted(key, 'apple-job-no-time');
    const run = await runJob({ apple, sealKeys: key.privateKeys }, at(HOUR), { hasTime: () => false });
    expect({ counts: run.counts, revokes: apple.revokes }).toMatchObject({
      counts: { claimed: 1, revoked: 0 },
      revokes: [],
    });
    await expect(followupsOf(user.userId)).resolves.toHaveLength(1);
  });

  it('is skipped where the function has no Apple key or no seal keys', async () => {
    const key = await testSealKey();
    const skipped = { outcome: 'skipped', counts: {} };
    await expect(runJob({ apple: null, sealKeys: key.privateKeys }, at(HOUR))).resolves.toStrictEqual(
      skipped,
    );
    await expect(runJob({ apple: fakeApple(), sealKeys: null }, at(HOUR))).resolves.toStrictEqual(skipped);
  });
});
