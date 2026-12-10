/**
 * The `apple_token` follow-up's subject (`<owner id> <client id> <envelope>`, written by
 * nett.queue_apple_token_followups) as the hourly job reads it, and the retry rules every follow-up
 * job shares (jobs/followups.ts, D-165).
 */
import { describe, expect, it } from 'vitest';
import { parseAppleFollowup } from '../../../src/auth/jobs.ts';
import { followupRetryWaitMs } from '../../../src/jobs/followups.ts';

const OWNER = '6f1c2a4e-8b3d-4f5a-9c7e-1d2b3a4c5e6f';
const ENVELOPE = 'v1.20261210-0a1b2c3d.BAAA.CCCC.ct';
const HOUR = 3_600_000;

describe('parseAppleFollowup', () => {
  it('reads the owner, the client id and the envelope', () => {
    expect(parseAppleFollowup(`${OWNER} com.nettsavings.app.web ${ENVELOPE}`)).toStrictEqual({
      ownerId: OWNER,
      clientId: 'com.nettsavings.app.web',
      envelope: ENVELOPE,
    });
  });

  it('reads the owner id in lowercase, as the envelope was sealed for it', () => {
    expect(parseAppleFollowup(`${OWNER.toUpperCase()} com.nettsavings.app ${ENVELOPE}`)?.ownerId).toBe(OWNER);
  });

  it('refuses any other shape', () => {
    const bad = [
      '',
      OWNER,
      `${OWNER} com.nettsavings.app`,
      `${OWNER} com.nettsavings.app ${ENVELOPE} extra`,
      `${OWNER}  com.nettsavings.app ${ENVELOPE}`,
      `not-a-uuid com.nettsavings.app ${ENVELOPE}`,
      `${OWNER} com_nettsavings ${ENVELOPE}`,
      `${OWNER} com.example.app ${ENVELOPE}`,
      `${OWNER} com.nettsavings.app `,
    ];
    expect(bad.map((subject) => parseAppleFollowup(subject))).toStrictEqual(bad.map(() => null));
  });
});

describe('followupRetryWaitMs', () => {
  it('doubles from an hour to a day, then stays at a day', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 30].map((attempts) => followupRetryWaitMs(attempts) / HOUR)).toStrictEqual([
      1, 2, 4, 8, 16, 24, 24, 24,
    ]);
  });

  it('never waits less than the vendor asked', () => {
    expect([followupRetryWaitMs(1, 3 * HOUR), followupRetryWaitMs(5, HOUR)]).toStrictEqual([
      3 * HOUR,
      16 * HOUR,
    ]);
  });

  it('treats no failures yet as the first wait', () => {
    expect(followupRetryWaitMs(0)).toBe(HOUR);
  });
});
