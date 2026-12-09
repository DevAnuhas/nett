/**
 * A bank feed against every other source, in both orders, on real Postgres: SMS, manual entry,
 * receipts, statements and Undo (D-128, D-070). Each test makes its own owner. Synthetic data only.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AI_DISCLOSURE_VERSION } from '@nett/core/ai-disclosure.ts';
import { accounts, entries, ingest, planning, review } from '@nett/server';
import { flagNeverPosted } from '@nett/server/engine/sweep.ts';
import { loadProfile, placeLockKey } from '@nett/server/engine/places.ts';
import { asUser, deleteTestUsers, supabaseAdminSql, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { blockedBy, holdRows } from '../../../server/test/db/lock-kit.ts';
import {
  booked,
  createBank,
  feedKit,
  newOccurrence,
  nextCapture,
  NOW,
  placeId,
  swapParsersForTests,
  testBank,
} from './feed-kit.ts';
import type { FeedWorld } from './feed-kit.ts';
import { call } from './mcp-kit.ts';

function rowsOf(result: { structured: Record<string, unknown> }): unknown {
  return result.structured.rows;
}

/** The transaction the receipt's first row posted or observed. */
function postedId(result: { structured: Record<string, unknown> }): string {
  const rows: unknown = result.structured.rows;
  const first: unknown = Array.isArray(rows) ? rows[0] : null;
  const id: unknown =
    typeof first === 'object' && first !== null ? Reflect.get(first, 'transactionId') : null;
  if (typeof id !== 'string') throw new TypeError('the receipt posted nothing');
  return id;
}

/** Each receipt row's `action:reason`, by occurrence id. */
function decisionsByOccurrence(result: { structured: Record<string, unknown> }): Record<string, string> {
  const rows: unknown = result.structured.rows;
  const out: Record<string, string> = {};
  for (const row of Array.isArray(rows) ? (rows as unknown[]) : []) {
    if (typeof row !== 'object' || row === null) continue;
    out[String(Reflect.get(row, 'occurrenceId'))] =
      `${String(Reflect.get(row, 'action'))}:${String(Reflect.get(row, 'reason'))}`;
  }
  return out;
}

async function questionsOf(world: FeedWorld) {
  const rows = await asUser(
    world.user,
    async (ctx) => ctx.tx<{ kind: string; notified: boolean }[]>`
      select kind, notified_at is not null as notified from nett.questions order by kind`,
  );
  return [...rows];
}

describe('a bank feed against the other sources, in every order', () => {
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
    anchor,
    preview,
    apply,
    feed,
    add,
    ingestSms,
    ingestSample,
    observedMovements,
    followUpStatement,
  } = feedKit(users);

  describe('bank messages and the feed', () => {
    it('holds a feed row over an SMS-first purchase when no match hint was sent', async () => {
      const world = await workspace();
      const sms = await ingestSample(world, 'purchase');
      const id = sms.detail?.transactionId;
      const receipt = await feed(world, { ...world.batch, rows: [booked()] });
      expect(rowsOf(receipt)).toMatchObject([
        { action: 'hold', reason: 'verify_existing_match', candidates: [id] },
      ]);
      await expect(observedMovements(world)).resolves.toMatchObject([{ id, source: 'sms' }]);
    });

    it('holds a feed row over an SMS-first foreign-currency estimate of the same merchant', async () => {
      const world = await workspace();
      const sms = await ingestSms(world, {
        type: 'purchase',
        amount: '9.99',
        ccy: 'USD',
        merchant: 'SAMPLE STREAM',
      });
      const id = sms.detail?.transactionId;
      // The bank's own rate is about 1.5 % above the indicative one the SMS used.
      const row = booked({ amount: { minor: -351_000, currency: 'LKR' }, description: 'Sample stream' });
      await expect(feed(world, { ...world.batch, rows: [row] }).then(rowsOf)).resolves.toMatchObject([
        { action: 'hold', reason: 'match_facts_conflict', candidates: [id] },
      ]);
      await expect(observedMovements(world)).resolves.toMatchObject([{ id, source: 'sms' }]);
    });

    it('holds a foreign-currency SMS after a feed movement known only by its booking day', async () => {
      const world = await workspace();
      const row = booked({
        amount: { minor: -351_000, currency: 'LKR' },
        description: 'Sample stream',
        purchaseDate: undefined,
        bookingDate: '2026-12-05',
      });
      await expect(feed(world, { ...world.batch, rows: [row] }).then(rowsOf)).resolves.toMatchObject([
        { action: 'create', bookingDate: '2026-12-05' },
      ]);
      const sms = await ingestSms(world, {
        type: 'purchase',
        amount: '9.99',
        ccy: 'USD',
        merchant: 'SAMPLE STREAM',
      });
      expect(sms.detail).toMatchObject({ outcome: 'unrouted' });
      await expect(observedMovements(world)).resolves.toMatchObject([
        { source: 'agent', amount_minor: -351_000 },
      ]);
      await expect(
        call(world.handler, world.read, 'get_review_queue', {}).then(
          (queue) => queue.structured.heldMessages,
        ),
      ).resolves.toMatchObject([{ amount: { minor: -999, currency: 'USD' }, date: '2026-12-03' }]);
    });

    it('holds a feed row with a tip over the SMS-first purchase', async () => {
      const world = await workspace();
      const sms = await ingestSms(world, { type: 'purchase', amount: '10.00', merchant: 'SAMPLE CAFE' });
      const row = booked({ amount: { minor: -1080, currency: 'LKR' }, description: 'Sample cafe' });
      await expect(feed(world, { ...world.batch, rows: [row] }).then(rowsOf)).resolves.toMatchObject([
        { action: 'hold', reason: 'match_facts_conflict', candidates: [sms.detail?.transactionId] },
      ]);
      await expect(observedMovements(world)).resolves.toHaveLength(1);
    });

    it('holds an SMS without the tip after the feed booked the payment with it', async () => {
      const world = await workspace();
      const row = booked({ amount: { minor: -1080, currency: 'LKR' }, description: 'Sample cafe' });
      await expect(feed(world, { ...world.batch, rows: [row] }).then(rowsOf)).resolves.toMatchObject([
        { action: 'create' },
      ]);
      const sms = await ingestSms(world, { type: 'purchase', amount: '10.00', merchant: 'SAMPLE CAFE' });
      expect(sms.detail).toMatchObject({ outcome: 'unrouted' });
      await expect(observedMovements(world)).resolves.toMatchObject([
        { source: 'agent', amount_minor: -1080 },
      ]);
    });

    it('posts a refund SMS after a feed purchase of the same amount as its own movement', async () => {
      const world = await workspace();
      await feed(world, { ...world.batch, rows: [booked()] });
      const refund = await ingestSms(world, { type: 'credit', amount: '12.01', at: '2026-12-05T09:00:00Z' });
      expect(refund.detail?.outcome).not.toBe('unrouted');
      const movements = await observedMovements(world);
      expect(movements.map((row) => [row.source, row.amount_minor])).toStrictEqual([
        ['agent', -1201],
        ['sms', 1201],
      ]);
    });

    it('stores an SMS that arrives while another session holds the feed movement, once it is released', async () => {
      const world = await workspace();
      const txn = postedId(await feed(world, { ...world.batch, rows: [booked()] }));
      // As an Undo or an edit would: the posting's row, for the length of a transaction.
      const hold = await holdRows(
        async (tx) => tx`select id from nett.transactions where id = ${txn} for update`,
      );
      try {
        const sms = ingestSample(world, 'purchase');
        await blockedBy(hold.pid);
        hold.release();
        await hold.done;
        await expect(sms).resolves.toMatchObject({ detail: { outcome: 'joined', transactionId: txn } });
      } finally {
        hold.release();
      }
      await expect(observedMovements(world)).resolves.toMatchObject([{ id: txn, source: 'agent' }]);
    });
  });

  describe('statements, captures and fees', () => {
    it('holds feed rows inside an already verified statement period', async () => {
      const world = await workspace();
      const statementAnchorId = await anchor(world);
      const before = await observedMovements(world);
      // The statement's own row, and a movement the statement does not show.
      const own = booked({
        purchaseDate: '2026-11-18',
        bookingDate: '2026-11-18',
        amount: { minor: -1500, currency: 'LKR' },
        description: 'Sample mart',
      });
      const unseen = booked({
        purchaseDate: '2026-11-20',
        bookingDate: '2026-11-20',
        amount: { minor: -999, currency: 'LKR' },
        description: 'Sample bakery',
      });
      const batch = {
        ...world.batch,
        statementAnchorId,
        coverage: { from: '2026-11-10', to: '2026-11-21' },
        rows: [own, unseen],
      };
      // A receipt lists rows by occurrence id, so each is found by its own.
      const receipt = await feed(world, batch);
      expect(receipt.structured.verifiedAsOf).toBe('2026-11-30');
      expect(decisionsByOccurrence(receipt)).toStrictEqual({
        [own.occurrenceId]: 'hold:verify_existing_match',
        [unseen.occurrenceId]: 'hold:overlaps_verified_statement',
      });
      await expect(observedMovements(world)).resolves.toStrictEqual(before);
    });

    it('compares an unmatched feed posting only with statement rows no other record took', async () => {
      const world = await workspace();
      const row = booked({ bookingDate: undefined });
      await expect(feed(world, { ...world.batch, rows: [row] }).then(rowsOf)).resolves.toMatchObject([
        { action: 'create', bookingDate: null },
      ]);
      // Another purchase at the same merchant, which the statement's only row is.
      const sms = await ingestSms(world, { type: 'purchase', amount: '5.00', merchant: 'SAMPLE KIOSK' });
      expect(sms.detail?.outcome).toBe('estimated');
      await expect(followUpStatement(world, -500, 'SAMPLE KIOSK')).resolves.toMatchObject({
        status: 'reconciled',
        summary: { matchedEstimates: 1, created: 0 },
      });
    });

    it('keeps identical payments in separate captures as two movements, and observes a known one', async () => {
      const world = await workspace();
      const first = booked();
      const second = booked();
      const one = await feed(world, { ...world.batch, rows: [first] });
      const two = await feed(world, nextCapture(world.batch, [second]));
      const again = await feed(world, nextCapture(world.batch, [newOccurrence(first)]));
      expect([rowsOf(one), rowsOf(two)]).toMatchObject([[{ action: 'create' }], [{ action: 'create' }]]);
      expect(rowsOf(again)).toMatchObject([{ action: 'observe', transactionId: postedId(one) }]);
      await expect(observedMovements(world)).resolves.toHaveLength(2);
    });

    it('posts a positive fee, a reversal, on its own facts', async () => {
      const world = await workspace();
      const reversal = booked({
        amount: { minor: 25, currency: 'LKR' },
        description: 'Synthetic fee reversal',
      });
      await expect(feed(world, { ...world.batch, rows: [reversal] }).then(rowsOf)).resolves.toMatchObject([
        { action: 'create' },
      ]);
      await expect(observedMovements(world)).resolves.toMatchObject([{ source: 'agent', amount_minor: 25 }]);
    });

    it('leaves a feed movement out of the never-posted sweep, while a manual estimate is asked about', async () => {
      const world = await workspace();
      const importId = await anchor(world);
      const posted = postedId(await feed(world, { ...world.batch, rows: [booked()] }));
      const manual = await add(world, {
        description: 'Sample bookshop',
        amount: { minor: 500, currency: 'LKR' },
      });
      // A later checkpoint far enough past both: the sweep's own trigger, staged directly.
      const admin = supabaseAdminSql();
      try {
        await admin`insert into nett.checkpoints (owner_id, account_id, as_of, balance_minor, currency, import_id)
          values (${world.user.userId}, ${world.bankId}, '2026-12-20', 0, 'LKR', ${importId})`;
      } finally {
        await admin.end({ timeout: 5 });
      }
      await asUser(world.user, async (ctx) => flagNeverPosted(ctx, await loadProfile(ctx)), { now: NOW });
      const asked = await asUser(
        world.user,
        async (ctx) => ctx.tx<{ transaction_id: string }[]>`
          select transaction_id from nett.questions where kind = 'never_posted'`,
      );
      expect(asked.map((q) => q.transaction_id)).toStrictEqual([manual.id]);
      expect(asked.map((q) => q.transaction_id)).not.toContain(posted);
    });
  });

  describe('manual entry, receipts, Undo and planning', () => {
    it('lets a merchant-only resemblance through and adds a confirmed duplicate only on request', async () => {
      const world = await workspace();
      await feed(world, { ...world.batch, rows: [booked()] });
      // Same merchant, a different amount five days later: another payment.
      await expect(
        add(world, { amount: { minor: 2500, currency: 'LKR' }, date: '2026-12-08' }),
      ).resolves.toMatchObject({ description: 'Sample kiosk' });
      const refusal = await add(world).catch((error: unknown) => error);
      expect(refusal).toMatchObject({ code: 'conflict', detail: { refusal: 'bank_feed_duplicate' } });
      await expect(add(world, { confirmNotDuplicate: true })).resolves.toMatchObject({
        description: 'Sample kiosk',
      });
      await expect(observedMovements(world)).resolves.toHaveLength(3);
    });

    it('lets a statement import and a receipt race over the same payment without a deadlock', async () => {
      const world = await workspace();
      const estimate = await add(world);
      // The statement import's order (D-070): the account's posting lock, then its candidates.
      const hold = await holdRows(
        async (tx) =>
          tx`select pg_advisory_xact_lock(hashtextextended(${placeLockKey('import', world.bankId)}, 0))`,
      );
      try {
        const receipt = asUser(
          world.user,
          async (ctx) =>
            entries.attachReceipt(ctx, {
              bytes: Uint8Array.of(255, 216, 255, 7),
              mimeType: 'image/jpeg',
              via: 'web',
              accountId: world.bankId,
              extracted: {
                merchant: 'Sample kiosk',
                date: '2026-12-03',
                total: { minor: 1201, currency: 'LKR' },
              },
            }),
          { now: NOW },
        );
        await blockedBy(hold.pid);
        // Had the receipt locked its candidate before the account, this would find it taken (and
        // the import, waiting on it, would deadlock with the receipt).
        const candidate = testSql()`select id from nett.transactions where id = ${estimate.id} for no key update nowait`;
        await expect(candidate).resolves.toHaveLength(1);
        hold.release();
        await hold.done;
        await expect(receipt).resolves.toMatchObject({ transactionId: estimate.id, joined: true });
      } finally {
        hold.release();
      }
    });

    it('refuses to Undo an entry the bank feed has linked, as a bank message', async () => {
      const world = await workspace();
      const ticket = await asUser(
        world.user,
        async (ctx) => {
          const added = await entries.addTransaction(ctx, {
            accountId: world.bankId,
            description: 'Sample kiosk',
            amount: { minor: 1201, currency: 'LKR' },
            direction: 'out',
            date: '2026-12-03',
          });
          return { id: added.id, version: await entries.entryVersion(ctx, added.id, 'add') };
        },
        { now: NOW },
      );
      await expect(
        feed(world, { ...world.batch, rows: [booked({ matchTransactionId: ticket.id })] }).then(rowsOf),
      ).resolves.toMatchObject([{ action: 'link', transactionId: ticket.id }]);
      await expect(
        asUser(world.user, async (ctx) =>
          entries.undoEntry(ctx, { transactionId: ticket.id, flow: 'add', version: ticket.version }),
        ),
      ).rejects.toMatchObject({ code: 'conflict', detail: { refusal: 'bank_message' } });
      await expect(observedMovements(world)).resolves.toMatchObject([{ id: ticket.id }]);
    });

    it('keeps a preview fresh across an unrelated SMS on another account', async () => {
      const world = await workspace();
      await createBank(world.user, {
        name: 'Sample card',
        aliases: [{ kind: 'account_number', value: '8000099999' }],
      });
      const proposed = await preview(world, { ...world.batch, rows: [booked()] });
      // Posts to the shared Uncategorised account, as the feed's own create will.
      const other = await asUser(
        world.user,
        async (ctx) =>
          ingest.ingestSms(ctx, {
            text: 'type=purchase;acct=9999;amount=7.00;ccy=LKR;merchant=SAMPLE NEWSAGENT',
            sender: 'TESTBANK',
            receivedAt: '2026-12-03T10:00:00Z',
            via: 'test',
          }),
        { now: NOW },
      );
      expect(other.detail?.transactionId).toStrictEqual(expect.any(String));
      await expect(apply(world, proposed).then(rowsOf)).resolves.toMatchObject([{ action: 'create' }]);
    });

    it('opens the pay cycle for a feed-posted salary with no push and no AI job', async () => {
      const world = await workspace();
      await asUser(
        world.user,
        async (ctx) => {
          const savings = await accounts.createAccount(ctx, {
            kind: 'bank',
            name: 'Sample savings',
            currency: 'LKR',
            isSpendable: false,
          });
          await planning.setPlan(ctx, {
            section: 'income',
            name: 'Sample Employer salary',
            isSalary: true,
            expectedMinor: 25_000_000,
            expectedDay: 3,
          });
          await planning.setPlan(ctx, {
            section: 'savings',
            mode: 'percent',
            value: 2000,
            fromAccountId: world.bankId,
            toAccountId: savings.id,
          });
          await review.addRule(ctx, {
            matchField: 'description',
            matchOp: 'contains',
            pattern: 'SAMPLE EMPLOYER',
            direction: 'credit',
            action: { type: 'income', incomeAccountId: await placeId(ctx, 'Sample Employer salary') },
            applyToExisting: false,
          });
        },
        { now: NOW },
      );
      await testSql()`update nett.profiles set ai_enabled = true, ai_consent_version = ${AI_DISCLOSURE_VERSION}, ai_consent_at = ${NOW}
        where owner_id = ${world.user.userId}`;
      const counts = async () => {
        const [row] = await asUser(
          world.user,
          async (ctx) => ctx.tx<{ cycles: number; notices: number; jobs: number }[]>`select
            (select count(*)::int from nett.pay_cycles) as cycles,
            (select count(*)::int from nett.notifications) as notices,
            (select count(*)::int from nett.ai_jobs) as jobs`,
        );
        return { ...row };
      };
      // The control: the same kind of unclassified purchase, added by hand, does get an AI job.
      await add(world, { description: 'Sample bookshop', amount: { minor: 500, currency: 'LKR' } });
      await expect(counts()).resolves.toStrictEqual({ cycles: 0, notices: 0, jobs: 1 });
      const rows = [
        booked({ amount: { minor: 25_000_000, currency: 'LKR' }, description: 'Sample Employer' }),
        booked({ amount: { minor: -700, currency: 'LKR' }, description: 'Sample newsagent' }),
      ];
      await expect(feed(world, { ...world.batch, rows }).then(rowsOf)).resolves.toMatchObject([
        { action: 'create' },
        { action: 'create' },
      ]);
      await expect(counts()).resolves.toStrictEqual({ cycles: 1, notices: 0, jobs: 1 });
      await expect(questionsOf(world)).resolves.toStrictEqual([
        { kind: 'categorize', notified: false },
        { kind: 'categorize', notified: false },
        { kind: 'savings_transfer', notified: false },
      ]);
    });
  });
});
