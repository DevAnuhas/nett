/**
 * A bank feed's quiet postings against the AI job queue (D-128). Whether a job is made depends on
 * Nett's global AI gate, which only gate.test.ts may hold open, so only it runs this. Synthetic
 * data only.
 */
import type { BankFeedBatch } from '../../../src/bank-feed-input.ts';
import { applyBankFeed, previewBankFeed } from '../../../src/bank-feed.ts';
import { swapParsersForTests } from '../../../src/engine/parsers.ts';
import { access, entries, ingest } from '../../../src/index.ts';
import { createBank } from '../engine/helpers.ts';
import { testBank } from '../engine/testbank.ts';
import { asUser, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';

const NOW = new Date('2026-12-09T12:00:00Z');

async function jobs(user: TestUser): Promise<number> {
  const [row] = await testSql()<{ n: number }[]>`
    select count(*)::int as n from nett.ai_jobs where owner_id = ${user.userId}`;
  return row?.n ?? 0;
}

/**
 * For an owner who consented, with the gate open: the AI jobs after a hand-added unclassified
 * purchase (the control), after a bank feed posts an unclassified purchase, and after an SMS joins
 * that posting. The feed and the join run the posting hooks quietly, so neither adds one.
 */
export async function feedQuietJobs(
  user: TestUser,
): Promise<{ control: number; feed: number; join: number }> {
  const bankId = await createBank(user, {
    name: 'Sample bank',
    aliases: [{ kind: 'account_number', value: '8000012301' }],
  });
  const restore = swapParsersForTests([testBank]);
  try {
    await asUser(
      user,
      async (ctx) =>
        entries.addTransaction(ctx, {
          accountId: bankId,
          description: 'Sample bookshop',
          amount: { minor: 500, currency: 'LKR' },
          direction: 'out',
          date: '2026-12-03',
        }),
      { now: NOW },
    );
    const control = await jobs(user);
    const token = await asUser(user, async (ctx) =>
      access.createAgentToken(ctx, { name: 'Sample feed', scope: 'read_write' }),
    );
    const actor = { type: 'agent_token' as const, id: token.item.id, scope: 'read_write' as const };
    const batch: BankFeedBatch = {
      batchId: crypto.randomUUID(),
      sourceId: crypto.randomUUID(),
      accountId: bankId,
      captureId: crypto.randomUUID(),
      coverage: { from: '2026-12-01', to: '2026-12-08' },
      rows: [
        {
          occurrenceId: crypto.randomUUID(),
          eventId: crypto.randomUUID(),
          state: 'booked',
          amount: { minor: -1201, currency: 'LKR' },
          purchaseDate: '2026-12-03',
          bookingDate: '2026-12-04',
          description: 'Sample kiosk',
        },
      ],
    };
    await asUser(
      user,
      async (ctx) => {
        const preview = await previewBankFeed(ctx, batch);
        return applyBankFeed(ctx, { batch, previewFingerprint: preview.previewFingerprint });
      },
      { actor, now: NOW },
    );
    const feed = await jobs(user);
    const joined = await asUser(
      user,
      async (ctx) =>
        ingest.ingestSms(ctx, {
          text: 'type=purchase;acct=2301;amount=12.01;ccy=LKR;merchant=SAMPLE KIOSK',
          sender: 'TESTBANK',
          receivedAt: '2026-12-03T09:00:00Z',
          via: 'test',
        }),
      { now: NOW },
    );
    if (joined.detail?.outcome !== 'joined') throw new Error('the SMS did not join the feed posting');
    return { control, feed, join: await jobs(user) };
  } finally {
    restore();
  }
}
