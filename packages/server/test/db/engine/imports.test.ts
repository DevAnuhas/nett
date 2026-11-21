/**
 * importStatement / getImport / getImportStatus against Postgres (ARCHITECTURE.md §5.2).
 * Tests run in random order: each one builds its own user and ledger.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getImport, getImportStatus, importStatement } from '../../../src/imports.ts';
import { swapParsersForTests } from '../../../src/engine/parsers.ts';
import { asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { balanceOf, createBank, linesOf, NOW, questionsOf, transactionsOf } from './helpers.ts';
import { statementFile, testBank } from './testbank.ts';
import type { FileRow } from './testbank.ts';

const NOV: FileRow[] = [
  { date: '2026-11-03', desc: 'PURCHASE SAMPLE FOOD APP', amount: -100_000 },
  { date: '2026-11-03', desc: 'TRANSFER K PERERA', amount: -1_500_000 },
  { date: '2026-11-03', desc: 'FEE K PERERA', amount: -2500 },
  { date: '2026-11-20', desc: 'INTEREST', amount: 12_345 },
];

function novFile(account: string): Uint8Array {
  return statementFile({ account, opening: 10_000_000, period: ['2026-11-01', '2026-11-30'], rows: NOV });
}

async function importFile(user: TestUser, bytes: Uint8Array, name = 'nov.txt') {
  return asUser(
    user,
    async (ctx) => importStatement(ctx, { fileName: name, bytes, mimeType: 'text/plain', via: 'test' }),
    {
      now: NOW,
    },
  );
}

describe('importStatement', () => {
  const users: TestUser[] = [];
  let restore: () => void;
  beforeAll(() => {
    restore = swapParsersForTests([testBank]);
  });
  afterAll(async () => {
    restore();
    await deleteTestUsers(...users);
  });

  async function setup(label: string, account: string): Promise<{ user: TestUser; bank: string }> {
    const user = await createTestUser(label);
    users.push(user);
    const bank = await createBank(user, {
      name: 'Test savings',
      aliases: [{ kind: 'account_number', value: account }],
    });
    return { user, bank };
  }

  it('reconciles a first import to the cent, with the opening plug and a checkpoint', async () => {
    const { user, bank } = await setup('imp-first', '8000000001');
    const result = await importFile(user, novFile('8000000001'));
    expect(result).toMatchObject({
      status: 'reconciled',
      account: { id: bank, name: 'Test savings' },
      closing: { minor: 8_409_845, currency: 'LKR' },
      ledgerClosing: { minor: 8_409_845, currency: 'LKR' },
      difference: { minor: 0, currency: 'LKR' },
      verifiedAsOf: '2026-11-30',
      heldReason: null,
    });
    expect(result.summary).toMatchObject({
      rows: 4,
      created: 4,
      feeLines: 1,
      openingAdjusted: true,
      questionsRaised: 2,
    });
    await expect(balanceOf(user, bank)).resolves.toStrictEqual({ balance: 8_409_845, cleared: 8_409_845 });
  });

  it('posts the fee to Bank fees and asks about the bare transfer and the purchase', async () => {
    const { user } = await setup('imp-fee', '8000000002');
    await importFile(user, novFile('8000000002'));
    const txns = await transactionsOf(user);
    const fee = txns.find((t) => t.kind === 'fee');
    await expect(linesOf(user, fee!.id)).resolves.toStrictEqual([
      ['Test savings', -2500],
      ['Bank fees', 2500],
    ]);
    const open = await questionsOf(user);
    expect(open.map((q) => q.kind).toSorted()).toStrictEqual(['categorize', 'transfer_or_spend']);
  });

  it('returns duplicate_file for the same bytes, pointing at the earlier import', async () => {
    const { user } = await setup('imp-dup', '8000000003');
    const first = await importFile(user, novFile('8000000003'));
    const again = await importFile(user, novFile('8000000003'));
    expect(again).toMatchObject({
      status: 'duplicate_file',
      importId: null,
      previousImportId: first.importId,
    });
    await expect(transactionsOf(user)).resolves.toHaveLength(5);
  });

  it('counts an overlapping export only once and continues the verified balance', async () => {
    const { user, bank } = await setup('imp-overlap', '8000000004');
    await importFile(user, novFile('8000000004'));
    const overlap = statementFile({
      account: '8000000004',
      opening: 10_000_000,
      period: ['2026-11-01', '2026-12-31'],
      rows: [...NOV, { date: '2026-12-05', desc: 'PURCHASE SAMPLE GROCER', amount: -45_000 }],
    });
    const result = await importFile(user, overlap, 'nov-dec.txt');
    expect(result.status).toBe('reconciled');
    expect(result.summary).toMatchObject({ skippedDuplicates: 4, created: 1 });
    await expect(balanceOf(user, bank)).resolves.toStrictEqual({ balance: 8_364_845, cleared: 8_364_845 });
  });

  it('holds a file older than verified history (out-of-order import)', async () => {
    const { user } = await setup('imp-old', '8000000005');
    const dec = statementFile({
      account: '8000000005',
      opening: 10_000_000,
      period: ['2026-12-01', '2026-12-31'],
      rows: [{ date: '2026-12-10', desc: 'INTEREST', amount: 100 }],
    });
    await expect(importFile(user, dec, 'dec.txt')).resolves.toMatchObject({ status: 'reconciled' });
    const result = await importFile(user, novFile('8000000005'));
    expect(result).toMatchObject({
      status: 'held',
      heldReason: { kind: 'older_than_verified', verifiedAsOf: '2026-12-31', lastRowDate: '2026-11-20' },
    });
  });

  it('shows status per account, and another user cannot read the import', async () => {
    const { user, bank } = await setup('imp-status', '8000000006');
    const done = await importFile(user, novFile('8000000006'));
    const status = await asUser(user, async (ctx) => getImportStatus(ctx));
    expect(status.accounts).toStrictEqual([
      { id: bank, name: 'Test savings', verifiedAsOf: '2026-11-30', estimatedSince: null, pendingCount: 0 },
    ]);
    expect(status.imports.map((i) => i.importId)).toStrictEqual([done.importId]);
    await expect(asUser(user, async (ctx) => getImport(ctx, done.importId!))).resolves.toMatchObject({
      status: 'reconciled',
    });
    const { user: other } = await setup('imp-other', '8000000099');
    await expect(asUser(other, async (ctx) => getImport(ctx, done.importId!))).rejects.toMatchObject({
      code: 'not_found',
    });
  });

  it('holds a broken row with the expected, printed and difference, writing nothing (J9)', async () => {
    const { user, bank } = await setup('imp-broken', '7000000001');
    const broken = statementFile({
      account: '7000000001',
      opening: 1_000_000,
      period: ['2026-11-01', '2026-11-30'],
      rows: [
        { date: '2026-11-02', desc: 'PURCHASE A', amount: -1000 },
        { date: '2026-11-03', desc: 'PURCHASE B', amount: -2000, balance: 998_000 },
      ],
    });
    const result = await importFile(user, broken, 'broken.txt');
    expect(result).toMatchObject({
      status: 'held',
      heldReason: { kind: 'self_check_failed' },
      selfCheck: {
        ok: false,
        failure: {
          kind: 'row_balance',
          seq: 1,
          expected: { minor: 997_000, currency: 'LKR' },
          printed: { minor: 998_000, currency: 'LKR' },
          difference: { minor: 1000, currency: 'LKR' },
        },
      },
      difference: { minor: 1000, currency: 'LKR' },
    });
    await expect(transactionsOf(user)).resolves.toHaveLength(0);
    await expect(balanceOf(user, bank)).resolves.toStrictEqual({ balance: 0, cleared: 0 });
  });

  it('holds a gap between statements (Nov then Jan) with the difference (J9)', async () => {
    const { user, bank } = await setup('imp-gap', '7000000002');
    const nov = statementFile({
      account: '7000000002',
      opening: 1_000_000,
      period: ['2026-11-01', '2026-11-30'],
      rows: [{ date: '2026-11-05', desc: 'INTEREST', amount: 500 }],
    });
    await expect(importFile(user, nov, 'nov.txt')).resolves.toMatchObject({ status: 'reconciled' });
    const jan = statementFile({
      account: '7000000002',
      opening: 1_250_500,
      period: ['2027-01-01', '2027-01-31'],
      rows: [{ date: '2027-01-05', desc: 'INTEREST', amount: 500 }],
    });
    const result = await importFile(user, jan, 'jan.txt');
    expect(result).toMatchObject({
      status: 'held',
      heldReason: {
        kind: 'opening_mismatch',
        statementOpening: { minor: 1_250_500, currency: 'LKR' },
        ledgerVerifiedBalance: { minor: 1_000_500, currency: 'LKR' },
        ledgerVerifiedAsOf: '2026-11-30',
        difference: { minor: 250_000, currency: 'LKR' },
      },
    });
    await expect(balanceOf(user, bank)).resolves.toStrictEqual({ balance: 1_000_500, cleared: 1_000_500 });
  });

  it('re-runs a held file once the missing statement is in (same bytes are not a duplicate)', async () => {
    const { user, bank } = await setup('imp-rerun', '7000000003');
    const nov = statementFile({
      account: '7000000003',
      opening: 1_000_000,
      period: ['2026-11-01', '2026-11-30'],
      rows: [{ date: '2026-11-05', desc: 'INTEREST', amount: 500 }],
    });
    const dec = statementFile({
      account: '7000000003',
      opening: 1_000_500,
      period: ['2026-12-01', '2026-12-31'],
      rows: [{ date: '2026-12-05', desc: 'INTEREST', amount: 700 }],
    });
    const jan = statementFile({
      account: '7000000003',
      opening: 1_001_200,
      period: ['2027-01-01', '2027-01-31'],
      rows: [{ date: '2027-01-05', desc: 'INTEREST', amount: 900 }],
    });
    await importFile(user, nov, 'nov.txt');
    await expect(importFile(user, jan, 'jan.txt')).resolves.toMatchObject({ status: 'held' });
    await expect(importFile(user, dec, 'dec.txt')).resolves.toMatchObject({ status: 'reconciled' });
    await expect(importFile(user, jan, 'jan.txt')).resolves.toMatchObject({ status: 'reconciled' });
    await expect(balanceOf(user, bank)).resolves.toStrictEqual({ balance: 1_002_100, cleared: 1_002_100 });
  });

  it('holds a file whose account no place is linked to', async () => {
    const { user } = await setup('imp-stray', '7000000004');
    const stray = statementFile({
      account: '1111111111',
      opening: 0,
      period: ['2026-11-01', '2026-11-30'],
      rows: [{ date: '2026-11-05', desc: 'INTEREST', amount: 1 }],
    });
    const result = await importFile(user, stray, 'stray.txt');
    expect(result).toMatchObject({
      status: 'held',
      account: null,
      heldReason: { kind: 'unknown_account', accountRef: '1111111111' },
    });
  });

  it('fails an unreadable file as unsupported', async () => {
    const { user } = await setup('imp-unsupported', '7000000005');
    const result = await importFile(user, new TextEncoder().encode('hello'), 'notes.txt');
    expect(result).toMatchObject({ status: 'failed', heldReason: { kind: 'unsupported' } });
  });
});
