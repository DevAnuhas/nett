/**
 * Shared steps of the bank feed hold DB tests (bank-feed-holds, bank-feed-duplicate-move): held and
 * settled messages, the duplicate question, and the requests the lock tests hold open. Synthetic
 * data only.
 */
import { expect, vi } from 'vitest';
import { entries, review } from '@nett/server';
import { neverPostedQuestion } from '@nett/core/questions/drafts.ts';
import type { Money, QuestionOption } from '@nett/core/types.ts';
import type { AnswerQuestionResult } from '@nett/server/contracts.ts';
import type { Ctx } from '@nett/server/db.ts';
import { placeLockKey } from '@nett/server/engine/places.ts';
import { persistQuestion } from '@nett/server/questions-store.ts';
import { asUser, testSql } from '../../../server/test/db/helpers.ts';
import { booked, NOW } from './feed-kit.ts';
import type { FeedKit, FeedWorld } from './feed-kit.ts';

export function LKR(minor: number): Money {
  return { minor, currency: 'LKR' };
}

/** A request the test holds open until `release()`: `ready` once it holds what it came for. */
export interface Held<T> {
  done: Promise<T>;
  ready: () => boolean;
  release: () => void;
}

/** A request the test watches: the backend running it, and whether it has ended. */
export interface Tracked<T> {
  done: Promise<T>;
  pid: () => number;
  ended: () => boolean;
}

/** The never-posted duplicate question: its id, its "It's the … row" option and the kept payment. */
export interface Asked {
  id: string;
  optionId: string;
  keptId: unknown;
}

export interface MessageState {
  status: string;
  settled_by: string | null;
  error: string | null;
}

/** The SMS originals a payment has as its evidence. */
export async function smsOriginals(world: FeedWorld, transactionId: string): Promise<string[]> {
  const rows = await asUser(
    world.user,
    async (ctx) => ctx.tx<{ original_id: string }[]>`
      select original_id from nett.evidence where transaction_id = ${transactionId} and role = 'sms'`,
  );
  return rows.map((row) => row.original_id);
}

export async function until(check: () => Promise<boolean> | boolean, what: string): Promise<void> {
  await vi.waitFor(
    async () => {
      if (!(await check())) throw new Error(`waiting for ${what}`);
    },
    { timeout: 10_000, interval: 20 },
  );
}

/**
 * Another request holding an account's posting lock (D-070) until `release()`. With `paymentId`, it
 * then locks that payment too, as an SMS, import or receipt on the account locks a payment it may join.
 */
export function holdPostingLock(accountId: string, opts: { paymentId?: string } = {}): Held<unknown> {
  let held = false;
  let released = false;
  const done = testSql().begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtextextended(${placeLockKey('import', accountId)}, 0))`;
    if (opts.paymentId !== undefined) {
      await tx`select id from nett.transactions where id = ${opts.paymentId} for no key update`;
    }
    held = true;
    await until(() => released, 'the test to let the posting lock go');
  });
  return {
    done,
    ready: () => held,
    release: () => {
      released = true;
    },
  };
}

/** Runs `fn` as the owner, saying which backend runs it and whether it has ended. */
export function tracked<T>(world: FeedWorld, fn: (ctx: Ctx) => Promise<T>): Tracked<T> {
  let pid = 0;
  let ended = false;
  const done = asUser(
    world.user,
    async (ctx) => {
      const [self] = await ctx.tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
      pid = self?.pid ?? -1;
      try {
        return await fn(ctx);
      } finally {
        ended = true;
      }
    },
    { now: NOW },
  );
  return { done, pid: () => pid, ended: () => ended };
}

/**
 * Until the request waits on a lock of this type (`advisory`: a posting lock; `transactionid`: a
 * row another transaction holds), or ends without waiting; whether it waited.
 */
export async function parkedOn(
  request: { pid: () => number; ended: () => boolean },
  locktype: 'advisory' | 'transactionid',
): Promise<boolean> {
  let parked = false;
  await until(async () => {
    if (request.ended()) return true;
    const [row] = await testSql()<{ n: number }[]>`
      select count(*)::int as n from pg_locks
      where pid = ${request.pid()}::int and locktype = ${locktype} and not granted`;
    parked = (row?.n ?? 0) > 0;
    return parked;
  }, `the request to wait on an ${locktype} lock, or end`);
  return parked;
}

/** Whether another transaction could lock this payment's row right now (it rolls straight back). */
export async function rowFree(transactionId: string): Promise<boolean> {
  try {
    await testSql().begin(async (tx) => {
      await tx`select id from nett.transactions where id = ${transactionId} for update nowait`;
    });
    return true;
  } catch {
    return false;
  }
}

/** Another request voiding a payment, its row held until `release()`. */
export function heldVoid(world: FeedWorld, transactionId: string): Held<void> {
  let voided = false;
  let released = false;
  const done = asUser(
    world.user,
    async (ctx) => {
      await entries.voidTransaction(ctx, transactionId, 'added by mistake');
      voided = true;
      await until(() => released, 'the test to let the void commit');
    },
    { now: NOW },
  );
  return {
    done,
    ready: () => voided,
    release: () => {
      released = true;
    },
  };
}

/** The open never-posted question about a payment, and its "It's the … row" option. */
export async function duplicateQuestion(world: FeedWorld, transactionId: string): Promise<Asked> {
  const [question] = await asUser(
    world.user,
    async (ctx) => ctx.tx<{ id: string; options: QuestionOption[]; context: Record<string, unknown> }[]>`
      select id, options, context from nett.questions
      where kind = 'never_posted' and status = 'open' and transaction_id = ${transactionId}`,
  );
  const duplicate = question?.options.find(
    (option) => option.action.type === 'void' && option.action.reason === 'duplicate',
  );
  if (question === undefined || duplicate === undefined) {
    throw new Error('no never-posted duplicate question');
  }
  return { id: question.id, optionId: duplicate.id, keptId: question.context.duplicateOfTransactionId };
}

export async function answerDuplicate(
  world: FeedWorld,
  asked: { id: string; optionId: string },
  now = NOW,
): Promise<AnswerQuestionResult> {
  return asUser(
    world.user,
    async (ctx) => review.answerQuestion(ctx, { questionId: asked.id, answer: { optionId: asked.optionId } }),
    {
      now,
    },
  );
}

/** Where a message stands: its status, the payment it settled into, and whether the queue holds it. */
export async function messageState(world: FeedWorld, originalId: unknown): Promise<MessageState | undefined> {
  const [row] = await asUser(
    world.user,
    async (ctx) => ctx.tx<{ status: string; settled_by: string | null; error: string | null }[]>`
      select status::text, parse->>'settledBy' as settled_by, parse->>'error' as error
      from nett.originals where id = ${String(originalId)}`,
  );
  return row;
}

/** The audit rows about a message, oldest first: action and detail. */
export async function messageAudits(
  world: FeedWorld,
  originalId: unknown,
): Promise<{ action: string; target_type: string; detail: unknown }[]> {
  const rows = await asUser(
    world.user,
    async (ctx) => ctx.tx<{ action: string; target_type: string; detail: unknown }[]>`
      select action, target_type, detail from nett.audit_log
      where action like 'message.%' and target_id = ${String(originalId)} order by id`,
  );
  return [...rows];
}

export async function duplicateLinks(world: FeedWorld, from: string): Promise<string[]> {
  const rows = await asUser(
    world.user,
    async (ctx) => ctx.tx<{ to_id: string }[]>`
      select to_transaction_id as to_id from nett.transaction_links
      where kind = 'duplicate_of' and from_transaction_id = ${from}`,
  );
  return rows.map((row) => row.to_id);
}

/**
 * After a payment was voided as a duplicate of `keptId`: its state and link, which of the two lists
 * the message as its SMS, where the message stands and what was audited about it.
 */
export async function afterDuplicate(
  world: FeedWorld,
  voided: string,
  keptId: string,
  originalId: unknown,
): Promise<Record<string, unknown>> {
  return {
    voided: await transactionState(world, voided),
    duplicateOf: await duplicateLinks(world, voided),
    smsOnVoided: await smsOriginals(world, voided),
    smsOnKept: await smsOriginals(world, keptId),
    message: await messageState(world, originalId),
    audits: await messageAudits(world, originalId),
  };
}

/** The feed's posting of this many minor units on the account. */
export async function feedPosting(world: FeedWorld, minor: number): Promise<string> {
  const [row] = await asUser(
    world.user,
    async (ctx) => ctx.tx<{ id: string }[]>`
      select t.id from nett.bank_feed_events e join nett.transactions t on t.id = e.transaction_id
      join nett.ledger_lines l on l.transaction_id = t.id and l.account_id = ${world.bankId}
      where l.amount_minor = ${minor}`,
  );
  if (row === undefined) throw new Error(`no feed posting of ${minor}`);
  return row.id;
}

export async function transactionState(world: FeedWorld, transactionId: string): Promise<string | undefined> {
  const [row] = await asUser(
    world.user,
    async (ctx) => ctx.tx<{ state: string }[]>`
      select state::text from nett.transactions where id = ${transactionId}`,
  );
  return row?.state;
}

/** The review queue's held bank messages on another day than NOW. */
export async function heldOn(world: FeedWorld, now: Date): Promise<unknown> {
  const queue = await asUser(world.user, async (ctx) => review.getReviewQueue(ctx), { now });
  return queue.heldMessages ?? [];
}

export function originalIdsOf(held: unknown): unknown[] {
  if (!Array.isArray(held)) return [];
  return held.map((message: unknown) => {
    const id: unknown =
      typeof message === 'object' && message !== null ? Reflect.get(message, 'originalId') : null;
    return id;
  });
}

/** The never-posted question asking whether `voidedId`'s cafe payment is a duplicate of `keptId`. */
export async function askDuplicate(world: FeedWorld, voidedId: string, keptId: string): Promise<Asked> {
  await asUser(
    world.user,
    async (ctx) =>
      persistQuestion(
        ctx,
        neverPostedQuestion({
          env: { thresholdMajor: 1_000_000 },
          transactionId: voidedId,
          placeName: 'Sample bank',
          facts: {
            amount: LKR(1000),
            direction: 'out',
            date: '2026-12-03',
            counterparty: 'Sample cafe',
            preposition: 'at',
          },
          probableRow: { transactionId: keptId, amount: LKR(1000), date: '2026-12-03' },
        }),
      ),
    { now: NOW },
  );
  return duplicateQuestion(world, voidedId);
}

function buildHoldSteps(kit: FeedKit) {
  const { workspace, feed, add, ingestSms, heldMessages } = kit;

  /** A cafe purchase SMS held over the feed's tipped booking of it (Rs 10.80). */
  async function heldCafe() {
    const world = await workspace();
    await feed(world, {
      ...world.batch,
      rows: [booked({ amount: LKR(-1080), description: 'Sample cafe' })],
    });
    const sms = await ingestSms(world, { type: 'purchase', amount: '10.00', merchant: 'SAMPLE CAFE' });
    expect(sms.detail).toMatchObject({ outcome: 'unrouted' });
    return { world, originalId: sms.detail?.originalId };
  }

  /** A held cafe message settled into the person's own add, with that add's Undo ticket. */
  async function settledByAdd() {
    const { world, originalId } = await heldCafe();
    const ticket = await asUser(
      world.user,
      async (ctx) => {
        const added = await entries.addTransaction(ctx, {
          accountId: world.bankId,
          description: 'Sample cafe',
          amount: LKR(1000),
          direction: 'out',
          date: '2026-12-03',
          confirmNotDuplicate: true,
        });
        return { id: added.id, version: await entries.entryVersion(ctx, added.id, 'add') };
      },
      { now: NOW },
    );
    await expect(smsOriginals(world, ticket.id)).resolves.toStrictEqual([originalId]);
    await expect(heldMessages(world)).resolves.toStrictEqual([]);
    return { world, originalId, ticket };
  }

  /**
   * A cafe message settled into the person's add, the same payment added again (the one kept), and
   * the never-posted question asking whether the first is a duplicate of it. No import asks this
   * today: a kept row that is exactly the message would have matched the voided entry. The answer
   * must still move it, so the question is written as an import writes it.
   */
  async function duplicateOfExactPayment() {
    const { world, originalId, ticket } = await settledByAdd();
    // The same cafe payment, added again: the one the person keeps.
    const kept = await add(world, {
      description: 'Sample cafe',
      amount: LKR(1000),
      confirmNotDuplicate: true,
    });
    return { world, originalId, ticket, kept, asked: await askDuplicate(world, ticket.id, kept.id) };
  }

  return { heldCafe, settledByAdd, duplicateOfExactPayment };
}

export type HoldSteps = ReturnType<typeof buildHoldSteps>;

/** Steps that build on the kit's world: a held cafe message, settled into an add, and its duplicate. */
export function holdSteps(kit: FeedKit): HoldSteps {
  return buildHoldSteps(kit);
}
