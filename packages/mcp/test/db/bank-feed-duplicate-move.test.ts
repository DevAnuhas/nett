/**
 * A payment voided as a duplicate of another (a never-posted question's "It's the … row"), when a
 * held bank message had settled into it (D-134): the message moves to the kept payment only when
 * that one passes the test a new payment must, and only under the locks D-070 names. Each test
 * makes its own owner. Synthetic data only.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { entries, review } from '@nett/server';
import { loadPlaces } from '@nett/server/engine/places.ts';
import { loadSnapshot } from '@nett/server/engine/reclassify.ts';
import { voidTxn } from '@nett/server/engine/voiding.ts';
import { deleteTestUsers, asUser } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { ACCOUNT, booked, feedKit, NOW, statementFile, swapParsersForTests, testBank } from './feed-kit.ts';
import {
  afterDuplicate,
  answerDuplicate,
  askDuplicate,
  duplicateQuestion,
  feedPosting,
  heldOn,
  heldVoid,
  holdPostingLock,
  holdSteps,
  LKR,
  messageState,
  originalIdsOf,
  parkedOn,
  rowFree,
  smsOriginals,
  tracked,
  transactionState,
  until,
} from './feed-hold-kit.ts';

describe('a held message settled into a payment voided as a duplicate', () => {
  const users: TestUser[] = [];
  let restore: () => void;
  beforeAll(() => {
    restore = swapParsersForTests([testBank]);
  });
  afterAll(async () => {
    restore();
    await deleteTestUsers(...users);
  });
  const kit = feedKit(users);
  const { workspace, feed, add, ingestSms, importFile, heldMessages } = kit;
  const { settledByAdd, duplicateOfExactPayment } = holdSteps(kit);

  it('moves the message to the kept payment when the voided one was its duplicate and the kept one is exactly it', async () => {
    const { world, originalId, ticket, kept, asked } = await duplicateOfExactPayment();
    expect(asked.keptId).toBe(kept.id);
    await answerDuplicate(world, asked);
    await expect(afterDuplicate(world, ticket.id, kept.id, originalId)).resolves.toStrictEqual({
      voided: 'void',
      duplicateOf: [kept.id],
      smsOnVoided: [],
      smsOnKept: [originalId],
      message: { status: 'parsed', settled_by: kept.id, error: null },
      audits: [
        {
          action: 'message.moved',
          target_type: 'original',
          detail: { fromTransactionId: ticket.id, transactionId: kept.id },
        },
      ],
    });
    await expect(heldMessages(world)).resolves.toStrictEqual([]);
  });

  it('takes the account posting lock before voiding a duplicate whose message may move (D-070)', async () => {
    const { world, originalId, ticket, kept, asked } = await duplicateOfExactPayment();
    const posting = holdPostingLock(world.bankId);
    await until(posting.ready, 'the posting lock to be held');
    const answering = tracked(world, async (ctx) =>
      review.answerQuestion(ctx, { questionId: asked.id, answer: { optionId: asked.optionId } }),
    );
    const waiting = { parked: false, voidedRowFree: false };
    try {
      waiting.parked = await parkedOn(answering, 'advisory');
      // Parked on the posting lock before it locked the payment it voids: that row is still free.
      waiting.voidedRowFree = await rowFree(ticket.id);
    } finally {
      posting.release();
    }
    await Promise.all([posting.done, answering.done]);
    expect(waiting).toStrictEqual({ parked: true, voidedRowFree: true });
    await expect(smsOriginals(world, kept.id)).resolves.toStrictEqual([originalId]);
    await expect(transactionState(world, ticket.id)).resolves.toBe('void');
  });

  it('holds the message again when another feed posting is exactly it too', async () => {
    const world = await workspace();
    // The feed has the tipped cafe 10.80 and a 10.00 elsewhere; the 10.00 cafe SMS is held over both.
    await feed(world, {
      ...world.batch,
      rows: [
        booked({ amount: LKR(-1080), description: 'Sample cafe' }),
        booked({ amount: LKR(-1000), description: 'Sample kiosk' }),
      ],
    });
    const sms = await ingestSms(world, { type: 'purchase', amount: '10.00', merchant: 'SAMPLE CAFE' });
    const added = await add(world, {
      description: 'Sample cafe',
      amount: LKR(1000),
      confirmNotDuplicate: true,
    });
    const kept = await add(world, {
      description: 'Sample cafe',
      amount: LKR(1000),
      confirmNotDuplicate: true,
    });
    await expect(smsOriginals(world, added.id)).resolves.toStrictEqual([sms.detail?.originalId]);
    // The person names the 10.00 posting the cafe: now it is exactly the message as well.
    const kiosk = await feedPosting(world, -1000);
    await asUser(
      world.user,
      async (ctx) => entries.editTransaction(ctx, { transactionId: kiosk, description: 'Sample cafe' }),
      { now: NOW },
    );
    await answerDuplicate(world, await askDuplicate(world, added.id, kept.id));
    await expect(messageState(world, sms.detail?.originalId)).resolves.toStrictEqual({
      status: 'unrouted',
      settled_by: null,
      error: 'bank_feed_overlap',
    });
    await expect(smsOriginals(world, kept.id)).resolves.toStrictEqual([]);
  });

  it('holds the message again when the kept payment is voided while the answer waits for it', async () => {
    const { world, originalId, kept, asked } = await duplicateOfExactPayment();
    const voiding = heldVoid(world, kept.id);
    await until(voiding.ready, 'the kept payment to be voided, uncommitted');
    const answering = tracked(world, async (ctx) =>
      review.answerQuestion(ctx, { questionId: asked.id, answer: { optionId: asked.optionId } }),
    );
    let parked = false;
    try {
      parked = await parkedOn(answering, 'transactionid');
    } finally {
      voiding.release();
    }
    await Promise.all([voiding.done, answering.done]);
    expect(parked).toBe(true);
    await expect(messageState(world, originalId)).resolves.toStrictEqual({
      status: 'unrouted',
      settled_by: null,
      error: 'bank_feed_overlap',
    });
    await expect(smsOriginals(world, kept.id)).resolves.toStrictEqual([]);
  });

  it('never waits for an account lock another request holds after locking the payment: the message is held again', async () => {
    const { world, originalId, ticket, kept } = await duplicateOfExactPayment();
    const posting = holdPostingLock(world.bankId);
    await until(posting.ready, 'the posting lock to be held');
    // The void without the answer's posting locks first, as no caller does today.
    const voiding = tracked(world, async (ctx) =>
      voidTxn(ctx, await loadSnapshot(ctx, await loadPlaces(ctx), ticket.id), 'duplicate', {
        keptId: kept.id,
      }),
    );
    let parked = true;
    try {
      parked = await parkedOn(voiding, 'advisory');
    } finally {
      posting.release();
    }
    await Promise.all([posting.done, voiding.done]);
    expect(parked).toBe(false);
    await expect(messageState(world, originalId)).resolves.toStrictEqual({
      status: 'unrouted',
      settled_by: null,
      error: 'bank_feed_overlap',
    });
    await expect(smsOriginals(world, kept.id)).resolves.toStrictEqual([]);
  });

  it('never waits for the kept payment before holding an account lock: an SMS holding both cannot close a cycle', async () => {
    const { world, originalId, ticket, kept } = await duplicateOfExactPayment();
    // An SMS, import or receipt on the account: its posting lock, then a payment it may join, the kept one.
    const sms = holdPostingLock(world.bankId, { paymentId: kept.id });
    await until(sms.ready, 'the posting lock and the kept payment to be held');
    const voiding = tracked(world, async (ctx) =>
      voidTxn(ctx, await loadSnapshot(ctx, await loadPlaces(ctx), ticket.id), 'duplicate', {
        keptId: kept.id,
      }),
    );
    let parked = true;
    try {
      parked = await parkedOn(voiding, 'transactionid');
    } finally {
      sms.release();
    }
    await Promise.all([sms.done, voiding.done]);
    expect(parked).toBe(false);
    await expect(messageState(world, originalId)).resolves.toStrictEqual({
      status: 'unrouted',
      settled_by: null,
      error: 'bank_feed_overlap',
    });
    await expect(smsOriginals(world, kept.id)).resolves.toStrictEqual([]);
  });

  it('holds the message again when the kept payment of a duplicate is not exactly it', async () => {
    const { world, originalId, ticket } = await settledByAdd();
    // The statement books the feed's tipped 10.80 and a 12.00 at the cafe: the person says the
    // 10.00 they added is the 12.00 row. A 10.00 message is not a 12.00 payment.
    const statement = statementFile({
      account: ACCOUNT,
      opening: 100_000,
      period: ['2026-12-01', '2026-12-15'],
      rows: [
        { date: '2026-12-04', desc: 'PURCHASE SAMPLE CAFE', amount: -1080 },
        { date: '2026-12-04', desc: 'PURCHASE SAMPLE CAFE', amount: -1200 },
      ],
    });
    const later = new Date('2026-12-20T09:00:00Z');
    await expect(importFile(world, 'cafe.txt', statement, { now: later })).resolves.toMatchObject({
      status: 'reconciled',
    });
    const asked = await duplicateQuestion(world, ticket.id);
    await answerDuplicate(world, asked, later);
    const keptId = String(asked.keptId);
    await expect(afterDuplicate(world, ticket.id, keptId, originalId)).resolves.toStrictEqual({
      voided: 'void',
      duplicateOf: [keptId],
      smsOnVoided: [],
      smsOnKept: [],
      message: { status: 'unrouted', settled_by: null, error: 'bank_feed_overlap' },
      audits: [
        { action: 'message.held_again', target_type: 'original', detail: { transactionId: ticket.id } },
      ],
    });
    await expect(heldOn(world, later).then(originalIdsOf)).resolves.toStrictEqual([originalId]);
  });
});
