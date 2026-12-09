/**
 * Per-delivery dedupe (D-133) through the real endpoint and ingest: with a delivery id, only the
 * same id with the same sender and text within 31 days is a retry, so identical alerts with
 * different ids are separate messages, and an id reused with another text is stored and flagged in
 * the audit log; without one, the same text within ±15 minutes stays one message, as before ids;
 * and the same text with and without an id within ±15 minutes is one message. Each test makes its
 * own owner and phone. Synthetic ComBank texts only.
 */
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createDevice } from '../../../src/access.ts';
import type { IngestSmsInput } from '../../../src/contracts.ts';
import { ingestSms } from '../../../src/ingest.ts';
import { createIngestHandler } from '../../../src/platform/ingest-http.ts';
import { createBank } from '../engine/helpers.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';

const NOW = new Date('2026-11-28T08:00:00Z');
const DAY_MS = 86_400_000;

/** A food delivery authorised on the card at `at` (12-hour, as ComBank prints it). */
function purchase(at: string, amount = '1,250.00'): string {
  return `Dear Cardholder, Purchase at SAMPLE FOOD DELIVERY 852 LK for LKR ${amount} on 28/11/26 ${at} has been authorised on your debit card ending #1234.`;
}

const CANCELLED =
  'YOUR TRANSACTION AT SAMPLE FOOD DELIVERY ON YOUR CARD ENDING WITH 1234 HAS BEEN CANCELLED.';

/** When the phone got the text, in Colombo time on 28 Nov. */
function colombo(time: string): string {
  return `2026-11-28T${time}+05:30`;
}

/** The same instant `days` later. */
function daysAfter(iso: string, days: number): Date {
  return new Date(Date.parse(iso) + days * DAY_MS);
}

interface Delivery {
  text: string;
  received_at: string;
  delivery_id?: unknown;
}

type Send = (body: Delivery) => Promise<Response>;

function post(token: string, body: Delivery): Request {
  return new Request('http://localhost/functions/v1/ingest', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ sender: 'COMBANK', ...body }),
  });
}

/** What the phone sees: the status and the body, nothing else. */
async function answer(res: Response): Promise<[number, unknown]> {
  return [res.status, await res.json()];
}

/** Sends one after another, as the phone does, and what each got back. */
async function sendInOrder(send: Send, bodies: readonly Delivery[]): Promise<[number, unknown][]> {
  const answers: [number, unknown][] = [];
  for (const body of bodies) {
    // oxlint-disable-next-line no-await-in-loop -- the phone sends them one after another
    answers.push(await answer(await send(body)));
  }
  return answers;
}

const ACCEPTED: [number, unknown] = [202, { status: 'accepted' }];
const DUPLICATE: [number, unknown] = [200, { status: 'duplicate' }];

async function storedCount(user: TestUser): Promise<number> {
  const [row] = await testSql()<{ n: number }[]>`
    select count(*)::int as n from nett.originals where owner_id = ${user.userId} and kind = 'sms'`;
  return row?.n ?? -1;
}

/** The card's SMS purchases, oldest first: their states. */
async function purchaseStates(user: TestUser): Promise<string[]> {
  const rows = await testSql()<{ state: string }[]>`
    select state::text from nett.transactions
    where owner_id = ${user.userId} and source = 'sms' and kind = 'purchase' order by purchase_date, created_at, id`;
  return rows.map((row) => row.state);
}

/** The cancellations' events, oldest first: how each was resolved, and whether it names a purchase. */
async function cancellations(user: TestUser): Promise<{ resolution: string; linked: boolean }[]> {
  const rows = await testSql()<{ resolution: string; linked: boolean }[]>`
    select resolution::text, linked_transaction_id is not null as linked from nett.sms_events
    where owner_id = ${user.userId} and kind = 'cancelled' order by created_at, id`;
  return [...rows];
}

/** The `ingest.sms` audit rows' details, oldest first: never the text, never the id. */
async function ingestAudits(user: TestUser): Promise<Record<string, unknown>[]> {
  const rows = await testSql()<{ detail: Record<string, unknown> }[]>`
    select detail from nett.audit_log where owner_id = ${user.userId} and action = 'ingest.sms' order by id`;
  return rows.map((row) => row.detail);
}

/** One ComBank alert through the use-case, as the phone's request would run it. */
async function ingestAs(user: TestUser, input: Omit<IngestSmsInput, 'sender' | 'via'>, now = NOW) {
  const result = await asUser(
    user,
    async (ctx) => ingestSms(ctx, { ...input, sender: 'COMBANK', via: 'test' }),
    {
      now,
    },
  );
  return result.status;
}

/** Statuses of the same message sent at each offset in days, one after another. */
async function sentOver(user: TestUser, input: Omit<IngestSmsInput, 'sender' | 'via'>, offsets: number[]) {
  const statuses: string[] = [];
  for (const days of offsets) {
    const at = daysAfter(input.receivedAt, days);
    // oxlint-disable-next-line no-await-in-loop -- in the order the phone sent them
    statuses.push(await ingestAs(user, { ...input, receivedAt: at.toISOString() }, at));
  }
  return statuses;
}

async function until(check: () => Promise<boolean> | boolean, what: string): Promise<void> {
  await vi.waitFor(
    async () => {
      if (!(await check())) throw new Error(`waiting for ${what}`);
    },
    { timeout: 10_000, interval: 20 },
  );
}

/** A delivery that stores its message and then keeps its transaction open until `release()`. */
function heldDelivery(user: TestUser, input: Omit<IngestSmsInput, 'sender' | 'via'>) {
  let stored = false;
  let released = false;
  const done = asUser(
    user,
    async (ctx) => {
      const result = await ingestSms(ctx, { ...input, sender: 'COMBANK', via: 'test' });
      stored = true;
      await until(() => released, 'the test to let the first delivery commit');
      return result.status;
    },
    { now: NOW },
  );
  return {
    done,
    stored: () => stored,
    release: () => {
      released = true;
    },
  };
}

/** A delivery that says which backend runs it, and whether it has ended. */
function trackedDelivery(user: TestUser, input: Omit<IngestSmsInput, 'sender' | 'via'>) {
  let pid = 0;
  let ended = false;
  const done = asUser(
    user,
    async (ctx) => {
      const [self] = await ctx.tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
      pid = self?.pid ?? -1;
      try {
        const result = await ingestSms(ctx, { ...input, sender: 'COMBANK', via: 'test' });
        return result.status;
      } finally {
        ended = true;
      }
    },
    { now: NOW },
  );
  return { done, pid: () => pid, ended: () => ended };
}

/** Until the delivery waits on an advisory lock, or ends without waiting; whether it waited. */
async function parkedOnAdvisoryLock(delivery: ReturnType<typeof trackedDelivery>): Promise<boolean> {
  let parked = false;
  await until(async () => {
    if (delivery.ended()) return true;
    const [row] = await testSql()<{ n: number }[]>`
      select count(*)::int as n from pg_locks
      where pid = ${delivery.pid()}::int and locktype = 'advisory' and not granted`;
    parked = (row?.n ?? 0) > 0;
    return parked;
  }, 'the second delivery to wait on an advisory lock, or end');
  return parked;
}

describe('per-delivery dedupe of bank SMS', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function phone(label: string): Promise<{ user: TestUser; send: Send }> {
    const user = await createTestUser(label);
    users.push(user);
    await createBank(user, {
      name: 'ComBank card',
      bankCode: 'combank',
      kind: 'credit_card',
      aliases: [{ kind: 'card_last4', value: '1234' }],
    });
    const { token } = await asUser(user, async (ctx) => createDevice(ctx, 'Sample phone'));
    const handler = createIngestHandler({ sql: testSql(), now: () => NOW });
    return { user, send: async (body) => handler(post(token, body)) };
  }

  it('keeps two identical purchases in the same minute with different ids as two messages', async () => {
    const { user, send } = await phone('delivery-twins');
    const text = purchase('12:43 PM');
    // The same second, even: only the ids tell them apart.
    const twins = [crypto.randomUUID(), crypto.randomUUID()].map((id) => ({
      text,
      received_at: colombo('12:44:05'),
      delivery_id: id,
    }));
    await expect(sendInOrder(send, twins)).resolves.toStrictEqual([ACCEPTED, ACCEPTED]);
    await expect(storedCount(user)).resolves.toBe(2);
    await expect(purchaseStates(user)).resolves.toStrictEqual(['estimated', 'estimated']);
  });

  it('keeps two cancellations with different ids, and both apply', async () => {
    const { user, send } = await phone('delivery-cancels');
    const sent = [
      { text: purchase('12:43 PM'), received_at: colombo('12:44:05'), delivery_id: crypto.randomUUID() },
      { text: CANCELLED, received_at: colombo('12:46:00'), delivery_id: crypto.randomUUID() },
      // Tried again, cancelled again: the second cancellation is word for word the first.
      { text: purchase('12:50 PM'), received_at: colombo('12:51:00'), delivery_id: crypto.randomUUID() },
      { text: CANCELLED, received_at: colombo('12:52:00'), delivery_id: crypto.randomUUID() },
    ];
    await expect(sendInOrder(send, sent)).resolves.toStrictEqual([ACCEPTED, ACCEPTED, ACCEPTED, ACCEPTED]);
    await expect(storedCount(user)).resolves.toBe(4);
    await expect(purchaseStates(user)).resolves.toStrictEqual(['void', 'void']);
    await expect(cancellations(user)).resolves.toStrictEqual([
      { resolution: 'voided', linked: true },
      { resolution: 'voided', linked: true },
    ]);
  });

  it('takes the same id twice as one message, a retry, however much later the phone sends it', async () => {
    const { user, send } = await phone('delivery-retry');
    const id = crypto.randomUUID();
    const text = purchase('12:43 PM');
    const sent = [
      { text, received_at: colombo('12:44:05'), delivery_id: id },
      // Past the same-text window: only the id says it is the same message. Upper case, as Swift sends it.
      { text, received_at: colombo('13:05:00'), delivery_id: id.toUpperCase() },
    ];
    await expect(sendInOrder(send, sent)).resolves.toStrictEqual([ACCEPTED, DUPLICATE]);
    await expect(storedCount(user)).resolves.toBe(1);
    const audits = await testSql()<{ result: string }[]>`
      select detail->>'result' as result from nett.audit_log
      where owner_id = ${user.userId} and action = 'ingest.sms' order by id`;
    expect(audits.map((row) => row.result)).toStrictEqual(['accepted', 'duplicate']);
  });

  it('stores a reused id with another text as another message, and flags the reuse in the audit', async () => {
    const { user, send } = await phone('delivery-reused');
    const id = crypto.randomUUID();
    const sent = [
      { text: purchase('12:43 PM'), received_at: colombo('12:44:05'), delivery_id: id },
      { text: purchase('12:50 PM'), received_at: colombo('12:51:00'), delivery_id: id },
    ];
    await expect(sendInOrder(send, sent)).resolves.toStrictEqual([ACCEPTED, ACCEPTED]);
    await expect(storedCount(user)).resolves.toBe(2);
    await expect(ingestAudits(user)).resolves.toStrictEqual([
      { sender: 'COMBANK', via: 'shortcut', result: 'accepted', outcome: 'estimated' },
      {
        sender: 'COMBANK',
        via: 'shortcut',
        result: 'accepted',
        outcome: 'estimated',
        deliveryIdReused: true,
      },
    ]);
  });

  it('still takes the same text within 15 minutes as one message when it comes without an id', async () => {
    const { user, send } = await phone('delivery-none');
    const text = purchase('12:43 PM');
    const sent = [
      { text, received_at: colombo('12:44:05') },
      { text, received_at: colombo('12:47:00') },
    ];
    await expect(sendInOrder(send, sent)).resolves.toStrictEqual([ACCEPTED, DUPLICATE]);
    // Even a second identical purchase is one message without ids: the limit the ids lift.
    await expect(storedCount(user)).resolves.toBe(1);
  });

  it('takes one alert the Shortcut and the app both sent as one message, whichever came first', async () => {
    const { user, send } = await phone('delivery-mixed');
    const early = purchase('12:43 PM');
    const late = purchase('12:50 PM');
    const sent = [
      // The Shortcut (no id), then the app (an id).
      { text: early, received_at: colombo('12:44:05') },
      { text: early, received_at: colombo('12:44:09'), delivery_id: crypto.randomUUID() },
      // The app, then the Shortcut.
      { text: late, received_at: colombo('12:51:00'), delivery_id: crypto.randomUUID() },
      { text: late, received_at: colombo('12:51:03') },
    ];
    await expect(sendInOrder(send, sent)).resolves.toStrictEqual([ACCEPTED, DUPLICATE, ACCEPTED, DUPLICATE]);
    await expect(storedCount(user)).resolves.toBe(2);
  });

  it('refuses a delivery id that is not a UUID, storing nothing', async () => {
    const { user, send } = await phone('delivery-refused');
    const refused = { text: purchase('12:43 PM'), received_at: colombo('12:44:05'), delivery_id: 'retry-1' };
    await expect(sendInOrder(send, [refused])).resolves.toStrictEqual([
      [400, { error: 'invalid_request', message: 'delivery_id must be a UUID' }],
    ]);
    await expect(storedCount(user)).resolves.toBe(0);
  });

  it('keeps one id to one owner: another owner sending the same id stores their own message', async () => {
    const body = {
      text: purchase('12:43 PM'),
      received_at: colombo('12:44:05'),
      delivery_id: crypto.randomUUID(),
    };
    const [ana, ben] = await Promise.all([phone('delivery-ana'), phone('delivery-ben')]);
    await expect(sendInOrder(ana.send, [body])).resolves.toStrictEqual([ACCEPTED]);
    await expect(sendInOrder(ben.send, [body])).resolves.toStrictEqual([ACCEPTED]);
    await expect(Promise.all([storedCount(ana.user), storedCount(ben.user)])).resolves.toStrictEqual([1, 1]);
  });

  describe('through the use-case', () => {
    it('takes an id as a retry for 31 days, and as a new message after', async () => {
      const { user } = await phone('delivery-window');
      const input = {
        text: purchase('12:43 PM'),
        receivedAt: colombo('12:44:05'),
        deliveryId: crypto.randomUUID(),
      };
      await expect(sentOver(user, input, [0, 30, 32])).resolves.toStrictEqual([
        'accepted',
        'duplicate',
        'accepted',
      ]);
    });

    it('stores a reused id with another text as its own message, even while the first is being stored', async () => {
      const { user } = await phone('delivery-reused-race');
      const deliveryId = crypto.randomUUID();
      const first = heldDelivery(user, {
        text: purchase('12:43 PM'),
        receivedAt: colombo('12:44:05'),
        deliveryId,
      });
      await until(first.stored, 'the first message to be stored');
      // The client reused the id for another alert: a bug of its, which must never cost the alert.
      // Both are on one card, so the second waits for the first at the card's posting lock, after
      // it was told apart: no lock on the id ever makes it a retry.
      const second = trackedDelivery(user, {
        text: purchase('12:43 PM', '1,300.00'),
        receivedAt: colombo('12:44:06'),
        deliveryId: deliveryId.toUpperCase(),
      });
      try {
        await parkedOnAdvisoryLock(second);
      } finally {
        first.release();
      }
      await expect(Promise.all([first.done, second.done])).resolves.toStrictEqual(['accepted', 'accepted']);
      await expect(storedCount(user)).resolves.toBe(2);
    });

    it('makes a retry of the same message, past the text window, wait for the first and answer duplicate', async () => {
      const { user } = await phone('delivery-retry-race');
      const deliveryId = crypto.randomUUID();
      const text = purchase('12:43 PM');
      const first = heldDelivery(user, { text, receivedAt: colombo('12:44:05'), deliveryId });
      await until(first.stored, 'the first message to be stored');
      // 21 minutes later: only the id says it is the same message, and only a lock makes it wait.
      const retry = trackedDelivery(user, { text, receivedAt: colombo('13:05:00'), deliveryId });
      let parked = false;
      try {
        parked = await parkedOnAdvisoryLock(retry);
      } finally {
        first.release();
      }
      await expect(Promise.all([first.done, retry.done])).resolves.toStrictEqual(['accepted', 'duplicate']);
      expect(parked).toBe(true);
      await expect(storedCount(user)).resolves.toBe(1);
    });
  });
});
