/**
 * Bank feed holds people can see and get past, on real Postgres (D-128): a posting without a
 * description, held messages leaving the queue, an SMS join with no AI job, and a savings move the
 * feed already has. Each test makes its own owner. Synthetic data only.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { planning, review } from '@nett/server';
import type { QuestionOption } from '@nett/core/types.ts';
import { asUser, deleteTestUsers } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { booked, feedKit, nextCapture, NOW, swapParsersForTests, testBank } from './feed-kit.ts';
import type { FeedWorld } from './feed-kit.ts';

const LKR = (minor: number) => ({ minor, currency: 'LKR' });

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : '';
}

async function smsEvidence(world: FeedWorld, transactionId: string): Promise<number | undefined> {
  const [row] = await asUser(
    world.user,
    async (ctx) => ctx.tx<{ n: number }[]>`
      select count(*)::int as n from nett.evidence where transaction_id = ${transactionId} and role = 'sms'`,
  );
  return row?.n;
}

/** The open payday question, its confirm option and its cycle. */
async function savingsQuestion(world: FeedWorld) {
  const [question] = await asUser(
    world.user,
    async (ctx) => ctx.tx<{ id: string; options: QuestionOption[]; context: { cycleId: string } }[]>`
      select id, options, context from nett.questions where kind = 'savings_transfer' and status = 'open'`,
  );
  const confirm = question?.options.find((option) => option.action.type === 'confirm_savings');
  if (question === undefined || confirm === undefined) throw new Error('no savings question');
  return { id: question.id, confirmId: confirm.id, cycleId: question.context.cycleId };
}

async function answerSavings(
  world: FeedWorld,
  asked: { id: string; confirmId: string },
  confirmNotDuplicate?: boolean,
) {
  return asUser(
    world.user,
    async (ctx) =>
      review.answerQuestion(ctx, {
        questionId: asked.id,
        answer: { optionId: asked.confirmId, confirmNotDuplicate },
      }),
    { now: NOW },
  );
}

const MOVED_WORDS =
  'This transfer may already be in the bank feed: Rs 50,000.00 out on 9 Dec, Sample savings transfer.';

describe('bank feed holds a person can see and get past', () => {
  const users: TestUser[] = [];
  let restore: () => void;
  beforeAll(() => {
    restore = swapParsersForTests([testBank]);
  });
  afterAll(async () => {
    restore();
    await deleteTestUsers(...users);
  });
  const {
    workspace,
    feed,
    add,
    ingestSms,
    ingestSample,
    observedMovements,
    salaried,
    consentToAi,
    footprint,
    heldMessages,
  } = feedKit(users);

  it('treats a feed posting without a description as no name, for a later SMS and a manual add', async () => {
    const world = await workspace();
    // The bank booked 52.50 with a tip; the feed gave no description.
    await feed(world, { ...world.batch, rows: [booked({ amount: LKR(-5250), description: undefined })] });
    const sms = await ingestSms(world, { type: 'purchase', amount: '50.00', merchant: 'SAMPLE CAFE' });
    expect(sms.detail).toMatchObject({ outcome: 'unrouted' });
    const refused = await add(world, { description: 'Sample cafe', amount: LKR(5000) }).catch(
      (error: unknown) => error,
    );
    expect(refused).toMatchObject({ code: 'conflict', detail: { refusal: 'bank_feed_duplicate' } });
    expect(messageOf(refused)).toBe(
      'This may already be in the bank feed: Rs 52.50 out on 3 Dec. Check it before adding this again.',
    );
    await expect(observedMovements(world)).resolves.toMatchObject([{ source: 'agent', amount_minor: -5250 }]);
  });

  it('lets a held message go once the person adds that payment by hand, as its evidence', async () => {
    const world = await workspace();
    await feed(world, { ...world.batch, rows: [booked({ amount: LKR(-1080), description: 'Sample cafe' })] });
    const sms = await ingestSms(world, { type: 'purchase', amount: '10.00', merchant: 'SAMPLE CAFE' });
    await expect(heldMessages(world)).resolves.toMatchObject([{ originalId: sms.detail?.originalId }]);
    await expect(add(world, { description: 'Sample cafe', amount: LKR(1000) })).rejects.toMatchObject({
      detail: { refusal: 'bank_feed_duplicate' },
    });
    const added = await add(world, {
      description: 'Sample cafe',
      amount: LKR(1000),
      confirmNotDuplicate: true,
    });
    await expect(heldMessages(world)).resolves.toStrictEqual([]);
    await expect(smsEvidence(world, added.id)).resolves.toBe(1);
  });

  it('lets a held message go once a later capture posts exactly that payment', async () => {
    const world = await workspace();
    await feed(world, { ...world.batch, rows: [booked({ amount: LKR(-1080), description: 'Sample cafe' })] });
    await ingestSms(world, { type: 'purchase', amount: '10.00', merchant: 'SAMPLE CAFE' });
    const later = await feed(
      world,
      nextCapture(world.batch, [booked({ amount: LKR(-1000), description: 'Sample cafe' })]),
    );
    expect(later.structured.rows).toMatchObject([{ action: 'create' }]);
    await expect(heldMessages(world)).resolves.toStrictEqual([]);
    const movements = await observedMovements(world);
    expect(movements.map((row) => row.amount_minor)).toStrictEqual([-1080, -1000]);
    await expect(smsEvidence(world, movements[1]!.id)).resolves.toBe(1);
  });

  it('makes no AI job when an SMS joins a feed posting', async () => {
    const world = await workspace();
    await consentToAi(world);
    // The control: an unclassified purchase added by hand does get one.
    await add(world, { description: 'Sample bookshop', amount: LKR(500) });
    await feed(world, { ...world.batch, rows: [booked()] });
    await expect(footprint(world)).resolves.toStrictEqual({ cycles: 0, notices: 0, jobs: 1 });
    await expect(ingestSample(world, 'purchase')).resolves.toMatchObject({ detail: { outcome: 'joined' } });
    await expect(footprint(world)).resolves.toStrictEqual({ cycles: 0, notices: 0, jobs: 1 });
  });

  /** A salary that opened a pay cycle proposing 50,000.00 to savings, and a feed that booked that move today. */
  async function movedAlready() {
    const world = await workspace();
    const { salaryId } = await salaried(world, 25);
    await add(world, {
      direction: 'in',
      description: 'SAMPLE EMPLOYER SALARY',
      amount: LKR(25_000_000),
      incomeAccountId: salaryId,
    });
    const moved = booked({
      amount: LKR(-5_000_000),
      description: 'Sample savings transfer',
      purchaseDate: '2026-12-09',
      bookingDate: undefined,
    });
    await expect(feed(world, { ...world.batch, rows: [moved] })).resolves.toMatchObject({
      structured: { rows: [{ action: 'create' }] },
    });
    return { world, asked: await savingsQuestion(world) };
  }

  it('refuses a savings move from the plan that the feed already has, naming it', async () => {
    const { world, asked } = await movedAlready();
    const refused = await asUser(
      world.user,
      async (ctx) =>
        planning.setPlan(ctx, { section: 'savings_decision', cycleId: asked.cycleId, decision: 'confirm' }),
      { now: NOW },
    ).catch((error: unknown) => error);
    expect(refused).toMatchObject({ code: 'conflict', detail: { refusal: 'bank_feed_duplicate' } });
    expect(messageOf(refused)).toContain(MOVED_WORDS);
  });

  it('refuses the payday answer too, and moves it once the person says it is another transfer', async () => {
    const { world, asked } = await movedAlready();
    await expect(answerSavings(world, asked)).rejects.toMatchObject({
      code: 'conflict',
      detail: { refusal: 'bank_feed_duplicate' },
    });
    await expect(answerSavings(world, asked, true)).resolves.toMatchObject({ questionId: asked.id });
    const transfers = await asUser(
      world.user,
      async (ctx) => ctx.tx<{ n: number }[]>`
        select count(*)::int as n from nett.transactions where kind = 'transfer' and description like 'Savings:%'`,
    );
    expect(transfers[0]?.n).toBe(1);
  });
});
