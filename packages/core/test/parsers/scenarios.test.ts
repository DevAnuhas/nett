import { describe, expect, it } from 'vitest';
import { detectStatementParser, parseSms } from '../../src/parsers/index.ts';
import type { ParsedSms, ParsedStatement } from '../../src/types.ts';
import { generateScenarios } from '../../../../scripts/lib/scenarios/build.ts';
import {
  listScenarios,
  loadBytes,
  loadExpected,
  loadSms,
  staleFiles,
} from '../../../../scripts/lib/scenarios/load.ts';
import type { ExpectedStatement } from '../../../../scripts/lib/scenarios/model.ts';
import { selfCheck } from '../fixtures/self-check.ts';
import type { SelfCheck } from '../fixtures/self-check.ts';

const NAMES = [
  'two-bank-nov-2026',
  'two-bank-dec-2026',
  'broken-row-nov-2026',
  'gap-jan-2027',
  'history-aug-nov-2026',
  'demo-3-months',
];
const WITH_SMS = ['two-bank-nov-2026', 'two-bank-dec-2026', 'demo-3-months'];

async function statementOf(scenario: string, file: string): Promise<ParsedStatement> {
  const bytes = await loadBytes(scenario, file);
  const result = detectStatementParser(file, bytes)?.parseStatement(file, bytes);
  if (result?.ok !== true) throw new Error(`${scenario}/${file} does not parse`);
  return result.statement;
}

function summary(st: ParsedStatement): Omit<ExpectedStatement, 'file' | 'selfCheck'> {
  return {
    bank: st.bankCode === 'combank' ? 'combank' : 'sampath',
    format: st.format,
    account: { kind: 'account_number', value: st.account.value },
    periodStart: st.periodStart,
    periodEnd: st.periodEnd,
    openingMinor: st.opening,
    closingMinor: st.closing,
    openingDerived: st.openingDerived,
    rowCount: st.rows.length,
  };
}

function expectedCheck(s: ExpectedStatement): SelfCheck {
  if (s.selfCheck.ok) return { ok: true };
  const c = s.selfCheck;
  return {
    ok: false,
    kind: 'row_balance',
    seq: c.seq,
    expected: c.expectedMinor,
    printed: c.printedMinor,
    difference: c.differenceMinor,
  };
}

async function closingOf(scenario: string, bank: 'combank' | 'sampath'): Promise<number> {
  const expected = await loadExpected(scenario);
  const found = expected.statements.find((s) => s.bank === bank);
  if (!found) throw new Error(`${scenario} has no ${bank} statement`);
  return found.closingMinor;
}

async function openingOf(scenario: string, bank: 'combank' | 'sampath'): Promise<number> {
  const expected = await loadExpected(scenario);
  const found = expected.statements.find((s) => s.bank === bank);
  if (!found) throw new Error(`${scenario} has no ${bank} statement`);
  return found.openingMinor;
}

async function smsTypes(
  scenario: string,
): Promise<{ count: number; byType: Partial<Record<ParsedSms['type'], number>>; sorted: boolean }> {
  const messages = await loadSms(scenario);
  const byType: Partial<Record<ParsedSms['type'], number>> = {};
  for (const m of messages) {
    const { parsed } = parseSms({
      text: m.text,
      sender: m.sender,
      receivedAt: m.received_at,
      timeZone: 'Asia/Colombo',
    });
    byType[parsed.type] = (byType[parsed.type] ?? 0) + 1;
  }
  const times = messages.map((m) => m.received_at);
  return { count: messages.length, byType, sorted: times.join('|') === times.toSorted().join('|') };
}

/** Rows whose printed balance differs between two statements: [seq, printed difference]. */
function balanceDiff(good: ParsedStatement, bad: ParsedStatement): [number, number][] {
  return good.rows.flatMap((r, i): [number, number][] => {
    const other = bad.rows[i]?.balance ?? null;
    return other === r.balance ? [] : [[i, (other ?? 0) - (r.balance ?? 0)]];
  });
}

describe('generated scenarios', () => {
  it('has exactly the documented scenarios on disk', async () => {
    const names = await listScenarios();
    expect(names.toSorted()).toStrictEqual(NAMES.toSorted());
  });

  it.each(NAMES)(
    '%s: every statement is sniffed by content, parses and matches expected.json',
    async (name) => {
      const expected = await loadExpected(name);
      const actual = await Promise.all(
        expected.statements.map(async (s) => summary(await statementOf(name, s.file))),
      );
      expect(actual).toStrictEqual(
        expected.statements.map(({ file: _file, selfCheck: _check, ...rest }) => rest),
      );
    },
  );

  it.each(NAMES)('%s: statements are self-consistent unless deliberately broken', async (name) => {
    const expected = await loadExpected(name);
    const checks = await Promise.all(
      expected.statements.map(async (s) => selfCheck(await statementOf(name, s.file))),
    );
    expect(checks).toStrictEqual(expected.statements.map((s) => expectedCheck(s)));
  });

  it.each(WITH_SMS)('%s: sms.json is in receive order and parses as expected.json says', async (name) => {
    const expected = await loadExpected(name);
    const actual = await smsTypes(name);
    expect(actual).toStrictEqual({ count: expected.sms?.count, byType: expected.sms?.byType, sorted: true });
    expect(actual.byType.unrecognised).toBeUndefined();
  });

  it('continues December from November and January from December, to the cent', async () => {
    const pairs = await Promise.all([
      Promise.all([openingOf('two-bank-dec-2026', 'combank'), closingOf('two-bank-nov-2026', 'combank')]),
      Promise.all([openingOf('two-bank-dec-2026', 'sampath'), closingOf('two-bank-nov-2026', 'sampath')]),
      Promise.all([openingOf('gap-jan-2027', 'combank'), closingOf('two-bank-dec-2026', 'combank')]),
    ]);
    expect(pairs.map(([opening, closing]) => opening - closing)).toStrictEqual([0, 0, 0]);
  });

  it('holds the January statement after November, with the December movement as the difference', async () => {
    const gap = await loadExpected('gap-jan-2027');
    const [held] = gap.heldImports;
    const nov = await closingOf('two-bank-nov-2026', 'combank');
    const dec = await closingOf('two-bank-dec-2026', 'combank');
    expect(held).toMatchObject({
      reason: 'opening_mismatch',
      statementOpeningMinor: dec,
      ledgerVerifiedMinor: nov,
      differenceMinor: dec - nov,
    });
  });

  it('breaks exactly one running balance, by Rs 50.00, in the broken-row scenario', async () => {
    const good = await statementOf('two-bank-nov-2026', 'combank.csv');
    const bad = await statementOf('broken-row-nov-2026', 'combank.csv');
    expect({
      diff: balanceDiff(good, bad),
      rows: bad.rows.map((r) => [r.txnDate, r.description, r.amount]),
      ends: [bad.opening, bad.closing],
    }).toStrictEqual({
      diff: [[6, 5000]],
      rows: good.rows.map((r) => [r.txnDate, r.description, r.amount]),
      ends: [good.opening, good.closing],
    });
  });

  it('covers the cases the engine acceptance tests rely on (November)', async () => {
    const e = await loadExpected('two-bank-nov-2026');
    expect({
      ownTransferFee: e.ownTransfers.map((o) => o.fee?.description),
      fx: e.fx.map((f) => [f.original, f.estimateMinorAt346, f.postedMinor]),
      folded: e.fees.folded.map((f) => [f.cashMinor, f.feeMinor]),
      neverPosted: e.neverPosted.map((n) => n.merchant),
      cancelled: e.cancelled.map((c) => c.merchant),
      retriedRows: e.declinedThenRetried.map((d) => d.retryRow?.file),
      otp: e.sms?.otpCount,
      refunds: e.refunds.length,
      pending: e.pendingAtEnd.map((p) => p.postsIn),
      people: e.peopleBalances.afterAnswers,
    }).toStrictEqual({
      ownTransferFee: ['IB CEFT CHGS 100000000001'],
      fx: [[{ minor: 350, currency: 'USD' }, 121_100, 121_540]],
      folded: [[500_000, 3000]],
      neverPosted: ['SAMPLE BOOKSHOP'],
      cancelled: ['SAMPLE FOOD DELIVERY'],
      retriedRows: ['sampath.xlsx'],
      otp: 1,
      refunds: 2,
      pending: ['two-bank-dec-2026'],
      people: { 'Ama Perera': 100_000, 'Kamal Silva': 0, 'Nimal Fernando': 100_000 },
    });
  });

  it('is exactly what the generator produces (regenerate with bun scripts/gen-scenarios.ts)', async () => {
    await expect(staleFiles(generateScenarios().files)).resolves.toStrictEqual([]);
  });
});
