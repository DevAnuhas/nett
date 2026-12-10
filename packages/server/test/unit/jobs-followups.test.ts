/**
 * The deletion follow-up rules every kind keeps (jobs/followups.ts, D-165, D-180): the wait between
 * tries and when a follow-up is given up.
 */
import { describe, expect, it } from 'vitest';
import {
  FOLLOWUP_GIVE_UP_AFTER_MS,
  FOLLOWUP_SKIP_WAIT_MS,
  followupRetryWaitMs,
} from '../../src/jobs/followups.ts';

const HOUR = 3_600_000;

describe('followupRetryWaitMs', () => {
  it('waits 1, 2, 4, 8, 16 hours, then a day', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 12].map((n) => followupRetryWaitMs(n) / HOUR)).toStrictEqual([
      1, 2, 4, 8, 16, 24, 24, 24,
    ]);
    expect(followupRetryWaitMs(0)).toBe(HOUR);
  });

  it('never waits less than the vendor asked', () => {
    expect([
      followupRetryWaitMs(1, 5 * HOUR),
      followupRetryWaitMs(6, 5 * HOUR),
      followupRetryWaitMs(3, HOUR),
    ]).toStrictEqual([5 * HOUR, 24 * HOUR, 4 * HOUR]);
  });

  it('gives a follow-up up 7 days after it was queued, and looks at a skipped one again in an hour', () => {
    expect([FOLLOWUP_GIVE_UP_AFTER_MS, FOLLOWUP_SKIP_WAIT_MS]).toStrictEqual([7 * 24 * HOUR, HOUR]);
  });
});
