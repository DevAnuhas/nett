import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { describe, expect, it } from 'vitest';
import { detectStatementParser, parseSms } from '../../src/parsers/index.ts';
import type { ParsedStatement } from '../../src/types.ts';
import { SCENARIOS_DIR, generateScenarios } from '../../../../scripts/lib/scenarios/build.ts';
import type { ExpectedJson } from '../../../../scripts/lib/scenarios/model.ts';
import { selfCheck } from '../fixtures/self-check.ts';

const ROOT = resolve(import.meta.dirname, '../../../..');
const DIR = join(ROOT, SCENARIOS_DIR);
const NAMES = [
  'two-bank-nov-2026',
  'two-bank-dec-2026',
  'broken-row-nov-2026',
  'gap-jan-2027',
  'demo-3-months',
];

function expectedOf(name: string): ExpectedJson {
  const parsed: unknown = JSON.parse(readFileSync(join(DIR, name, 'expected.json'), 'utf8'));
  return parsed as ExpectedJson;
}

function statementOf(name: string, file: string): ParsedStatement {
  const bytes = new Uint8Array(readFileSync(join(DIR, name, file)));
  const parser = detectStatementParser(file, bytes);
  const result = parser?.parseStatement(file, bytes);
  if (!result?.ok)
    throw new Error(`${name}/${file} does not parse: ${result?.error ?? 'no plug-in recognised it'}`);
  return result.statement;
}

function smsOf(name: string): { sender: string; text: string; received_at: string }[] {
  const parsed: unknown = JSON.parse(readFileSync(join(DIR, name, 'sms.json'), 'utf8'));
  return parsed as { sender: string; text: string; received_at: string }[];
}

function squash(text: string): string {
  return text.replaceAll(/\s+/gu, ' ').trim();
}

/**
 * JSON by value and Markdown modulo whitespace (the formatter owns their layout); statement files
 * byte for byte (as bytes: SheetJS's ArrayBuffer may come from another realm under vitest).
 */
function sameContent(path: string, disk: Buffer, generated: string | Uint8Array): boolean {
  if (path.endsWith('.json'))
    return isDeepStrictEqual(JSON.parse(disk.toString('utf8')), JSON.parse(String(generated)));
  if (path.endsWith('.md')) return squash(disk.toString('utf8')) === squash(String(generated));
  return Buffer.compare(disk, Buffer.from(generated)) === 0;
}

describe('generated scenarios', () => {
  it('has exactly the documented scenarios on disk', () => {
    const dirs = readdirSync(DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
    expect(dirs.toSorted()).toStrictEqual(NAMES.toSorted());
  });

  it.each(NAMES)('%s: every statement parses, is sniffed by content and matches expected.json', (name) => {
    const expected = expectedOf(name);
    for (const s of expected.statements) {
      const st = statementOf(name, s.file);
      expect(st.bankCode).toBe(s.bank);
      expect({
        format: st.format,
        account: st.account,
        periodStart: st.periodStart,
        periodEnd: st.periodEnd,
        openingMinor: st.opening,
        closingMinor: st.closing,
        openingDerived: st.openingDerived,
        rowCount: st.rows.length,
      }).toStrictEqual({
        format: s.format,
        account: s.account,
        periodStart: s.periodStart,
        periodEnd: s.periodEnd,
        openingMinor: s.openingMinor,
        closingMinor: s.closingMinor,
        openingDerived: s.openingDerived,
        rowCount: s.rowCount,
      });
    }
  });

  it.each(NAMES)('%s: statements are self-consistent unless deliberately broken', (name) => {
    for (const s of expectedOf(name).statements) {
      const check = selfCheck(statementOf(name, s.file));
      const want = s.selfCheck.ok
        ? { ok: true }
        : {
            ok: false,
            kind: 'row_balance',
            seq: s.selfCheck.seq,
            expected: s.selfCheck.expectedMinor,
            printed: s.selfCheck.printedMinor,
            difference: s.selfCheck.differenceMinor,
          };
      expect(check).toStrictEqual(want);
    }
  });

  it.each(['two-bank-nov-2026', 'two-bank-dec-2026', 'demo-3-months'])(
    '%s: sms.json parses as expected.json says',
    (name) => {
      const expected = expectedOf(name);
      const messages = smsOf(name);
      const byType: Record<string, number> = {};
      for (const m of messages) {
        const { parsed } = parseSms({
          text: m.text,
          sender: m.sender,
          receivedAt: m.received_at,
          timeZone: 'Asia/Colombo',
        });
        byType[parsed.type] = (byType[parsed.type] ?? 0) + 1;
      }
      expect(messages).toHaveLength(expected.sms?.count ?? -1);
      expect(byType).toStrictEqual(expected.sms?.byType);
      expect(byType.unrecognised).toBeUndefined();
      expect(messages.map((m) => m.received_at)).toStrictEqual(messages.map((m) => m.received_at).toSorted());
    },
  );

  it('continues December from November and January from December, to the cent', () => {
    const nov = expectedOf('two-bank-nov-2026').statements;
    const dec = expectedOf('two-bank-dec-2026').statements;
    const jan = expectedOf('gap-jan-2027').statements;
    for (const bank of ['combank', 'sampath'] as const) {
      expect(dec.find((s) => s.bank === bank)?.openingMinor).toBe(
        nov.find((s) => s.bank === bank)?.closingMinor,
      );
    }
    expect(jan[0]?.openingMinor).toBe(dec.find((s) => s.bank === 'combank')?.closingMinor);
  });

  it('holds the January statement after November with the December movement as the difference', () => {
    const [held] = expectedOf('gap-jan-2027').heldImports;
    const novClosing = expectedOf('two-bank-nov-2026').statements.find(
      (s) => s.bank === 'combank',
    )?.closingMinor;
    const decClosing = expectedOf('two-bank-dec-2026').statements.find(
      (s) => s.bank === 'combank',
    )?.closingMinor;
    expect(held).toMatchObject({
      reason: 'opening_mismatch',
      statementOpeningMinor: decClosing,
      ledgerVerifiedMinor: novClosing,
      differenceMinor: (decClosing ?? 0) - (novClosing ?? 0),
    });
  });

  it('breaks exactly one running balance by Rs 50.00 in the broken-row scenario', () => {
    const good = statementOf('two-bank-nov-2026', 'combank.csv');
    const bad = statementOf('broken-row-nov-2026', 'combank.csv');
    const differing = good.rows.flatMap((r, i) =>
      r.balance === bad.rows[i]?.balance
        ? []
        : [{ seq: i, delta: (bad.rows[i]?.balance ?? 0) - (r.balance ?? 0) }],
    );
    expect(differing).toStrictEqual([{ seq: 6, delta: 5000 }]);
    expect(bad.rows.map((r) => [r.txnDate, r.description, r.amount])).toStrictEqual(
      good.rows.map((r) => [r.txnDate, r.description, r.amount]),
    );
    expect([bad.opening, bad.closing]).toStrictEqual([good.opening, good.closing]);
  });

  it('covers the cases the engine acceptance tests rely on (November)', () => {
    const e = expectedOf('two-bank-nov-2026');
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

  it('is exactly what the generator produces (regenerate with bun scripts/gen-scenarios.ts)', () => {
    const mismatches = generateScenarios().files.flatMap((file) =>
      sameContent(file.path, readFileSync(join(DIR, file.path)), file.content) ? [] : [file.path],
    );
    expect(mismatches).toStrictEqual([]);
  });
});
