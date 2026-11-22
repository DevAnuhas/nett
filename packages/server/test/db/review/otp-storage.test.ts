/**
 * Review probe (security/money review): an SMS whose one-time code the detector missed was stored
 * verbatim in nett.originals.body, even when the sender is not a bank the user has a place at
 * (the allow-list runs after the insert). Synthetic text, synthetic 000000 code.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { ingestSms } from '../../../src/ingest.ts';
import { asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { NOW } from '../engine/helpers.ts';

describe('review: ingest stores what the OTP detector misses', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  it('does not persist a one-time code from a sender outside the allow-list', async () => {
    const user = await createTestUser('rev-otp');
    users.push(user);
    const text = 'Your login code: 000000. Do not share it.';
    const result = await asUser(
      user,
      async (ctx) =>
        ingestSms(ctx, { text, sender: 'EXAMPLEAPP', receivedAt: '2026-12-02T09:00:00+05:30', via: 'test' }),
      { now: NOW },
    );
    const stored = await asUser(
      user,
      async (ctx) =>
        ctx.tx<{ body: string | null; status: string }[]>`select body, status::text from nett.originals`,
    );
    expect({ result: result.status, stored: [...stored] }).toStrictEqual({ result: 'dropped', stored: [] });
  });
});
