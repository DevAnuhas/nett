import { describe, expect, it } from 'vitest';
import { array, assert, constantFrom, integer, property, record, string, uint8Array } from 'fast-check';
import {
  parseComBankStatement,
  sniffComBankStatement,
} from '../../../src/parsers/banks/combank/statement.ts';
import { combankDate, writeComBankCsv } from '../../../src/parsers/banks/combank/fixtures/statement.ts';
import { addDays } from '../../../src/parsers/shared/dates.ts';
import type { ParsedStatement } from '../../../src/types.ts';
import { selfCheck } from '../../fixtures/self-check.ts';

const enc = new TextEncoder();

/** The sample from docs/bank-formats.md, verbatim. */
const DOC_SAMPLE = `Account Number,Currency,Opening Balance,Deposits, Withdrawals,Closing Balance

"8000000001","LKR","12,000.00","80,000.00","50,000.00","42,000.00"


"Transaction Date","Effective Date","Description","Payments","Receipts","Balance"
"03 Aug 2026","03 Aug 2026","PURCHASE   SAMPLE FOOD APP","1,000.00","0.00","11,000.00"
"03 Aug 2026","30 Jul 2026","PURCHASE   SAMPLE SUPERMARKET","500.00","0.00","10,500.00"
`;

function parse(text: string, name = 'statement.csv'): ReturnType<typeof parseComBankStatement> {
  return parseComBankStatement(name, enc.encode(text));
}

function statementOf(result: ReturnType<typeof parseComBankStatement>): ParsedStatement {
  if (!result.ok) throw new Error(`expected ok, got ${result.error}: ${result.detail ?? ''}`);
  return result.statement;
}

function ok(text: string): ParsedStatement {
  return statementOf(parse(text));
}

describe('combank statement: the documented sample', () => {
  it('parses header totals and rows in file order', () => {
    expect(ok(DOC_SAMPLE)).toStrictEqual({
      bankCode: 'combank',
      format: 'combank-csv-v1',
      account: { kind: 'account_number', value: '8000000001' },
      currency: 'LKR',
      periodStart: '2026-08-03',
      periodEnd: '2026-08-03',
      opening: 1_200_000,
      closing: 4_200_000,
      openingDerived: false,
      closingDerived: false,
      rows: [
        {
          seq: 0,
          txnDate: '2026-08-03',
          valueDate: '2026-08-03',
          description: 'PURCHASE SAMPLE FOOD APP',
          amount: -100_000,
          balance: 1_100_000,
        },
        {
          seq: 1,
          txnDate: '2026-08-03',
          valueDate: '2026-07-30',
          description: 'PURCHASE SAMPLE SUPERMARKET',
          amount: -50_000,
          balance: 1_050_000,
        },
      ],
    } satisfies ParsedStatement);
  });

  it('is sniffed by content', () => {
    expect(sniffComBankStatement('statement.csv', enc.encode(DOC_SAMPLE))).toBe(true);
    expect(sniffComBankStatement('export (3).txt', enc.encode(DOC_SAMPLE))).toBe(true);
    expect(sniffComBankStatement('statement.csv', enc.encode('Date,Amount\n2026-01-01,5'))).toBe(false);
  });
});

describe('combank statement: layout variants', () => {
  const rows = `"Transaction Date","Effective Date","Description","Payments","Receipts","Balance"
"01 Nov 2026","31 Oct 2026","PURCHASE   SAMPLE CAFE","850.00","0.00","9,150.00"
"02 Nov 2026","02 Nov 2026","KAMAL SILVA","0.00","1,000.00","10,150.00"
`;
  const header = `Account Number,Currency,Opening Balance,Deposits, Withdrawals,Closing Balance

"8000000001","LKR","10,000.00","1,000.00","850.00","10,150.00"


`;

  it('handles CRLF line endings and a UTF-8 BOM', () => {
    const bom = String.fromCodePoint(65_279);
    const bytes = enc.encode(`${bom}${header}${rows}`.replaceAll('\n', '\r\n'));
    expect(statementOf(parseComBankStatement('s.csv', bytes)).rows).toHaveLength(2);
  });

  it('handles unquoted cells and extra blank lines', () => {
    const text = `${header}\n\n${rows.replaceAll('"PURCHASE   SAMPLE CAFE"', 'PURCHASE SAMPLE CAFE').replaceAll('"0.00"', '0.00')}\n\n`;
    expect(ok(text).rows.map((r) => r.amount)).toStrictEqual([-85_000, 100_000]);
  });

  it('collapses padding inside descriptions', () => {
    expect(ok(header + rows).rows[0]?.description).toBe('PURCHASE SAMPLE CAFE');
  });

  it('nets a row with both payments and receipts', () => {
    const text = `${header.replace('"10,150.00"\n', '"10,050.00"\n')}"Transaction Date","Effective Date","Description","Payments","Receipts","Balance"
"01 Nov 2026","01 Nov 2026","ODD ROW","100.00","150.00","10,050.00"
`;
    expect(ok(text).rows[0]?.amount).toBe(5000);
  });

  it('accepts a missing effective date column', () => {
    const text = `${header}"Transaction Date","Description","Payments","Receipts","Balance"
"01 Nov 2026","PURCHASE SAMPLE CAFE","850.00","0.00","9,150.00"
"02 Nov 2026","KAMAL SILVA","0.00","1,000.00","10,150.00"
`;
    expect(ok(text).rows[0]?.valueDate).toBeNull();
  });

  it('accepts negative (overdrawn) balances', () => {
    const text = `Account Number,Currency,Opening Balance,Deposits, Withdrawals,Closing Balance
"8000000001","LKR","100.00","0.00","850.00","-750.00"
"Transaction Date","Effective Date","Description","Payments","Receipts","Balance"
"01 Nov 2026","01 Nov 2026","PURCHASE SAMPLE CAFE","850.00","0.00","-750.00"
`;
    const s = ok(text);
    expect([s.rows[0]?.balance, s.closing]).toStrictEqual([-75_000, -75_000]);
  });

  it('derives opening and closing when the header values are blank', () => {
    const text = `Account Number,Currency,Opening Balance,Deposits, Withdrawals,Closing Balance
"8000000001","LKR","","","",""
${rows}`;
    const s = ok(text);
    expect([s.opening, s.closing, s.openingDerived, s.closingDerived]).toStrictEqual([
      1_000_000,
      1_015_000,
      true,
      true,
    ]);
  });

  it('reads other date spellings', () => {
    const text = `${header}"Transaction Date","Effective Date","Description","Payments","Receipts","Balance"
"1-Nov-2026","31/10/2026","PURCHASE SAMPLE CAFE","850.00","0.00","9,150.00"
"02 NOV 2026","2026-11-02","KAMAL SILVA","0.00","1,000.00","10,150.00"
`;
    expect(ok(text).rows.map((r) => [r.txnDate, r.valueDate])).toStrictEqual([
      ['2026-11-01', '2026-10-31'],
      ['2026-11-02', '2026-11-02'],
    ]);
  });

  it('takes the period from the earliest and latest transaction dates', () => {
    const text = `${header}"Transaction Date","Effective Date","Description","Payments","Receipts","Balance"
"05 Nov 2026","05 Nov 2026","A","850.00","0.00","9,150.00"
"28 Nov 2026","27 Nov 2026","B","0.00","1,000.00","10,150.00"
`;
    const s = ok(text);
    expect([s.periodStart, s.periodEnd]).toStrictEqual(['2026-11-05', '2026-11-28']);
  });
});

describe('combank statement: errors (never throws)', () => {
  const header = `Account Number,Currency,Opening Balance,Deposits, Withdrawals,Closing Balance
"8000000001","LKR","10,000.00","0.00","850.00","9,150.00"
"Transaction Date","Effective Date","Description","Payments","Receipts","Balance"
`;
  it.each([
    ['no transaction table', 'hello,world\n1,2', 'not_combank_csv'],
    ['empty file', '', 'not_combank_csv'],
    ['no rows', header, 'no_rows'],
    ['bad date', `${header}"31 Feb 2026","31 Feb 2026","X","850.00","0.00","9,150.00"\n`, 'bad_row'],
    ['bad amount', `${header}"01 Nov 2026","01 Nov 2026","X","8,50.00","0.00","9,150.00"\n`, 'bad_row'],
    ['bad balance', `${header}"01 Nov 2026","01 Nov 2026","X","850.00","0.00","nine"\n`, 'bad_row'],
    [
      'no account header',
      '"Transaction Date","Effective Date","Description","Payments","Receipts","Balance"\n"01 Nov 2026","01 Nov 2026","X","850.00","0.00","9,150.00"\n',
      'no_account_header',
    ],
    ['bad currency', header.replace('"LKR"', '"RUPEES"'), 'bad_header'],
    ['bad opening', header.replace('"10,000.00"', '"ten"'), 'bad_header'],
  ])('%s -> %s', (_name, text, error) => {
    expect(parse(text)).toMatchObject({ ok: false, error });
  });

  it('rejects files over 10 MB', () => {
    const result = parseComBankStatement('big.csv', new Uint8Array(10 * 1024 * 1024 + 1));
    expect(result).toMatchObject({ ok: false, error: 'too_large' });
  });

  it('never throws on random bytes', () => {
    assert(
      property(uint8Array({ maxLength: 2000 }), (bytes) => {
        expect(parseComBankStatement('x.csv', bytes).ok).toBeTypeOf('boolean');
        expect(sniffComBankStatement('x.csv', bytes)).toBeTypeOf('boolean');
      }),
    );
  });

  it('never throws on random text with the right headers', () => {
    assert(
      property(string({ unit: 'binary', maxLength: 600 }), (tail) => {
        expect(parse(`${header}${tail}`).ok).toBeTypeOf('boolean');
      }),
    );
  });
});

describe('combank statement: writer round-trip', () => {
  const rowArb = record({
    offset: integer({ min: 0, max: 30 }),
    lag: integer({ min: 0, max: 5 }),
    description: constantFrom(
      'PURCHASE   SAMPLE CAFE',
      'K PERERA',
      'INTEREST',
      'IB CEFT CHGS K PERERA',
      'WITHDRAWAL SAMPLE ATM',
    ),
    amount: integer({ min: -50_000_000, max: 50_000_000 }).filter((n) => n !== 0),
  });

  it('parses exactly what the writer wrote, and the file is self-consistent', () => {
    assert(
      property(
        integer({ min: -1_000_000, max: 100_000_000 }),
        array(rowArb, { minLength: 1, maxLength: 40 }),
        constantFrom('\n', '\r\n'),
        (opening, specs, eol) => {
          const rows = [...specs]
            .toSorted((a, b) => a.offset - b.offset)
            .map((r) => ({
              txnDate: addDays('2026-11-01', r.offset),
              valueDate: addDays('2026-11-01', r.offset - r.lag),
              description: r.description,
              amount: r.amount,
            }));
          const out = writeComBankCsv({
            accountNumber: '8000000001',
            currency: 'LKR',
            opening,
            rows,
            lineEnding: eol,
          });
          const s = statementOf(parseComBankStatement('w.csv', out.bytes));
          expect(s.opening).toBe(opening);
          expect(s.closing).toBe(out.closing);
          expect(s.rows.map((r) => [r.txnDate, r.valueDate, r.amount, r.balance])).toStrictEqual(
            rows.map((r, i) => [r.txnDate, r.valueDate, r.amount, out.balances[i]]),
          );
          expect(selfCheck(s)).toStrictEqual({ ok: true });
        },
      ),
    );
  });

  it('formats dates the way ComBank does', () => {
    expect(combankDate('2026-08-03')).toBe('03 Aug 2026');
  });

  it('can print a deliberately wrong balance', () => {
    const out = writeComBankCsv({
      accountNumber: '8000000001',
      currency: 'LKR',
      opening: 100_000,
      rows: [
        { txnDate: '2026-11-01', description: 'A', amount: -1000 },
        { txnDate: '2026-11-02', description: 'B', amount: -1000, printedBalance: 103_000 },
        { txnDate: '2026-11-03', description: 'C', amount: -1000 },
      ],
    });
    expect(selfCheck(statementOf(parseComBankStatement('w.csv', out.bytes)))).toStrictEqual({
      ok: false,
      kind: 'row_balance',
      seq: 1,
      expected: 98_000,
      printed: 103_000,
      difference: 5000,
    });
  });
});
