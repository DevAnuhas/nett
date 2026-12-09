/**
 * The bank feed DB tests' world: a synthetic owner with one bank account, read and write grants,
 * the real MCP handler, and the other sources (SMS, manual entry, statements). Synthetic data only.
 */
import type { BankFeedBatch, BankFeedRow } from '@nett/server/bank-feed-input.ts';
import { access, accounts, entries, imports, ingest, planning, review } from '@nett/server';
import type { AddTransactionInput } from '@nett/server/contracts.ts';
import type { Actor } from '@nett/server/db.ts';
import { statementFile } from '../../../server/test/db/engine/testbank.ts';
import { createBank, placeId } from '../../../server/test/db/engine/helpers.ts';
import { createNettMcpHandler } from '../../src/server.ts';
import { asUser, createTestUser, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { call, RESOURCE } from './mcp-kit.ts';

export { swapParsersForTests } from '@nett/server/engine/parsers.ts';
export { createBank, placeId } from '../../../server/test/db/engine/helpers.ts';
export { statementFile, testBank } from '../../../server/test/db/engine/testbank.ts';

export const NOW = new Date('2026-12-09T12:00:00Z');
export const ACCOUNT = '8000012301';

export function booked(overrides: Partial<BankFeedRow> = {}): BankFeedRow {
  return {
    occurrenceId: crypto.randomUUID(),
    eventId: crypto.randomUUID(),
    state: 'booked',
    amount: { minor: -1201, currency: 'LKR' },
    purchaseDate: '2026-12-03',
    bookingDate: '2026-12-04',
    description: 'Sample kiosk',
    ...overrides,
  };
}

export function newOccurrence(row: BankFeedRow): BankFeedRow {
  return { ...row, occurrenceId: crypto.randomUUID() };
}

/** The same source and account in a new capture. */
export function nextCapture(batch: BankFeedBatch, rows: BankFeedRow[]): BankFeedBatch {
  return { ...batch, batchId: crypto.randomUUID(), captureId: crypto.randomUUID(), rows };
}

export interface SampleSms {
  type: 'purchase' | 'credit' | 'transfer';
  /** The account number's last digits the bank prints (default 2301, the world's bank). */
  acct?: string;
  amount: string;
  ccy?: string;
  merchant?: string;
  at?: string;
}

/** Every helper takes the world it acts on; users are collected for the file's afterAll. */
function buildFeedKit(users: TestUser[]) {
  async function workspace() {
    const user = await createTestUser('feed');
    users.push(user);
    const bankId = await createBank(user, {
      name: 'Sample bank',
      aliases: [{ kind: 'account_number', value: ACCOUNT }],
    });
    const [read, write] = await asUser(user, async (ctx) => [
      await access.createAgentToken(ctx, { name: 'Read sample', scope: 'read' }),
      await access.createAgentToken(ctx, { name: 'Write sample', scope: 'read_write' }),
    ]);
    const handler = createNettMcpHandler({
      sql: testSql(),
      resourceUrl: RESOURCE,
      authorizationServer: null,
      oauth: null,
      now: () => NOW,
    });
    const batch: BankFeedBatch = {
      accountId: bankId,
      batchId: crypto.randomUUID(),
      sourceId: crypto.randomUUID(),
      captureId: crypto.randomUUID(),
      coverage: { from: '2026-12-01', to: '2026-12-08' },
      rows: [
        { occurrenceId: crypto.randomUUID(), state: 'pending', amount: { minor: -1201, currency: 'LKR' } },
      ],
    };
    return { user, bankId, read: read.token, write: write.token, writeId: write.item.id, handler, batch };
  }

  type World = Awaited<ReturnType<typeof workspace>>;

  /** Imports as the owner, on NOW unless `as` names another day or who imports. */
  async function importFile(
    world: World,
    fileName: string,
    bytes: Uint8Array,
    as: { now?: Date; actor?: Partial<Actor> } = {},
  ) {
    return asUser(
      world.user,
      async (ctx) => imports.importStatement(ctx, { fileName, bytes, mimeType: 'text/plain', via: 'test' }),
      { now: as.now ?? NOW, actor: as.actor },
    );
  }

  /** A reconciled November statement: the account is verified to 30 Nov. */
  async function anchor(world: World) {
    const bytes = statementFile({
      account: ACCOUNT,
      opening: 100_000,
      period: ['2026-11-01', '2026-11-30'],
      rows: [{ date: '2026-11-18', desc: 'PURCHASE SAMPLE MART', amount: -1500 }],
    });
    const result = await importFile(world, 'sample.txt', bytes);
    if (result.status !== 'reconciled' || result.importId === null) {
      throw new Error('Synthetic anchor did not reconcile');
    }
    return result.importId;
  }

  async function preview(world: World, batch: BankFeedBatch, token = world.write) {
    const result = await call(world.handler, token, 'preview_bank_feed', batch);
    if (result.isError || typeof result.structured.previewFingerprint !== 'string') {
      throw new TypeError(result.text);
    }
    return { batch, previewFingerprint: result.structured.previewFingerprint, proposal: result.structured };
  }

  async function apply(world: World, input: { batch: BankFeedBatch; previewFingerprint: string }) {
    return call(world.handler, world.write, 'apply_bank_feed', {
      batch: input.batch,
      previewFingerprint: input.previewFingerprint,
    });
  }

  async function status(world: World, batchId: string) {
    return call(world.handler, world.read, 'get_bank_feed_status', { batchId });
  }

  async function add(world: World, input: Partial<AddTransactionInput> = {}) {
    return asUser(
      world.user,
      async (ctx) =>
        entries.addTransaction(ctx, {
          accountId: world.bankId,
          description: 'Sample kiosk',
          amount: { minor: 1201, currency: 'LKR' },
          direction: 'out',
          date: '2026-12-03',
          ...input,
        }),
      { now: NOW },
    );
  }

  async function manual(world: World, description: string) {
    return add(world, { description });
  }

  /**
   * One bank alert. Its time, when given, is printed in the text as a bank prints it: two alerts
   * with the same text within 15 minutes are one SMS sent twice (ingest's dedupe), never two.
   */
  async function ingestSms(world: World, sms: SampleSms) {
    const merchant = sms.merchant === undefined ? '' : `;merchant=${sms.merchant}`;
    const at = sms.at === undefined ? '' : `;at=${sms.at}`;
    return asUser(
      world.user,
      async (ctx) =>
        ingest.ingestSms(ctx, {
          text: `type=${sms.type};acct=${sms.acct ?? '2301'};amount=${sms.amount};ccy=${sms.ccy ?? 'LKR'}${merchant}${at}`,
          sender: 'TESTBANK',
          receivedAt: sms.at ?? '2026-12-03T09:00:00Z',
          via: 'test',
        }),
      { now: NOW },
    );
  }

  async function ingestSample(world: World, type: 'credit' | 'purchase') {
    return ingestSms(world, { type, amount: '12.01', merchant: 'SAMPLE KIOSK' });
  }

  /** The account's live movements, oldest first, as a plain array. */
  async function observedMovements(world: World) {
    const rows = await asUser(
      world.user,
      async (ctx) => ctx.tx<
        { id: string; source: string; amount_minor: number }[]
      >`select t.id, t.source, l.amount_minor
      from nett.transactions t join nett.ledger_lines l on t.id = l.transaction_id
      where l.account_id = ${world.bankId} and t.state <> 'void' order by t.created_at, t.id`,
    );
    return [...rows];
  }

  async function followUpStatement(world: World, amount: number, desc: string) {
    const bytes = statementFile({
      account: ACCOUNT,
      opening: 0,
      period: ['2026-12-01', '2026-12-08'],
      rows: [{ date: '2026-12-04', desc, amount }],
    });
    return importFile(world, 'sample-after-feed.txt', bytes);
  }

  /**
   * A salary of 250,000.00 due on `expectedDay`, 20 % of it to a savings account, and a rule that
   * files the employer's credits as that salary.
   */
  async function salaried(world: World, expectedDay: number) {
    return asUser(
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
          expectedDay,
        });
        await planning.setPlan(ctx, {
          section: 'savings',
          mode: 'percent',
          value: 2000,
          fromAccountId: world.bankId,
          toAccountId: savings.id,
        });
        const salaryId = await placeId(ctx, 'Sample Employer salary');
        await review.addRule(ctx, {
          matchField: 'description',
          matchOp: 'contains',
          pattern: 'SAMPLE EMPLOYER',
          direction: 'credit',
          action: { type: 'income', incomeAccountId: salaryId },
          applyToExisting: false,
        });
        return { savingsId: savings.id, salaryId };
      },
      { now: NOW },
    );
  }

  /** Pay cycles and notifications (each a push) the owner has. */
  async function footprint(world: World) {
    const [row] = await asUser(
      world.user,
      async (ctx) => ctx.tx<{ cycles: number; notices: number }[]>`select
        (select count(*)::int from nett.pay_cycles) as cycles,
        (select count(*)::int from nett.notifications) as notices`,
    );
    return { ...row };
  }

  /** The review queue's held bank messages, as MCP reads them (absent: none). */
  async function heldMessages(world: World): Promise<unknown> {
    const queue = await call(world.handler, world.read, 'get_review_queue', {});
    return queue.structured.heldMessages ?? [];
  }

  /** Preview then apply one batch: the receipt's rows, or the error text. */
  async function feed(world: World, batch: BankFeedBatch) {
    return apply(world, await preview(world, batch));
  }

  return {
    workspace,
    anchor,
    preview,
    apply,
    feed,
    status,
    add,
    manual,
    ingestSms,
    ingestSample,
    observedMovements,
    followUpStatement,
    importFile,
    salaried,
    footprint,
    heldMessages,
  };
}

export type FeedKit = ReturnType<typeof buildFeedKit>;
export type FeedWorld = Awaited<ReturnType<FeedKit['workspace']>>;

export function feedKit(users: TestUser[]): FeedKit {
  return buildFeedKit(users);
}
