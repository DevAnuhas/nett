import { describe, expect, it } from 'vitest';
import { array, assert, constantFrom, integer, property, record, uint8Array } from 'fast-check';
import { utils, write } from 'xlsx';
import {
  parseSampathStatement,
  sniffSampathStatement,
} from '../../../src/parsers/banks/sampath/statement.ts';
import { writeSampathXlsx } from '../../../src/parsers/banks/sampath/fixtures/statement.ts';
import type { SampathXlsxSpec } from '../../../src/parsers/banks/sampath/fixtures/statement.ts';
import { writeComBankCsv } from '../../../src/parsers/banks/combank/fixtures/statement.ts';
import { addDays } from '../../../src/parsers/shared/dates.ts';
import type { ParsedStatement, StatementParseResult } from '../../../src/types.ts';
import { selfCheck } from '../../fixtures/self-check.ts';

const GENERATED = { year: 2026, month: 12, day: 2, hour: 15, minute: 35, second: 35 };

/** The sample in docs/bank-formats.md (opening derived: 150.00 - (-50.00) = 200.00). */
function docSpec(overrides: Partial<SampathXlsxSpec> = {}): SampathXlsxSpec {
  return {
    accountNumber: '100000000001',
    holderName: 'A SAMPLE HOLDER',
    address: '1 SAMPLE ROAD, COLOMBO 05',
    currency: 'LKR',
    periodStart: '2026-08-01',
    periodEnd: '2026-11-30',
    generatedAt: GENERATED,
    opening: 20_000,
    rows: [
      { txnDate: '2026-11-02', description: 'Fee:Service Charge01-10-2026 TO 31-10-2026', amount: -5000 },
      { txnDate: '2026-11-02', description: 'OWN TFR NOV', amount: 10_000_000 },
      { txnDate: '2026-11-12', description: 'eCom PAYPAL                    12345678', amount: -30_000 },
      { txnDate: '2026-11-12', description: 'eCom/REV PAYPAL                12345678', amount: 30_000 },
    ],
    ...overrides,
  };
}

function statementOf(result: StatementParseResult): ParsedStatement {
  if (!result.ok) throw new Error(`expected ok, got ${result.error}: ${result.detail ?? ''}`);
  return result.statement;
}

function xlsxFromRows(sheets: unknown[][][]): Uint8Array {
  const wb = utils.book_new();
  for (const [i, rows] of sheets.entries()) {
    utils.book_append_sheet(wb, utils.aoa_to_sheet(rows), `S${i}`);
  }
  const out: unknown = write(wb, { type: 'array', bookType: 'xlsx' });
  if (!(out instanceof ArrayBuffer)) throw new TypeError('expected an ArrayBuffer');
  return new Uint8Array(out);
}

const META = [
  ['Sampath Vishwa Internet Banking - Account Statement'],
  ['Account Number:', '100000000001'],
  ['Statement Period:', '01-11-2026 to 30-11-2026'],
  ['Currency:', 'LKR'],
];
const HEADER = ['Tran Date', 'Particulars', 'DR/CR', 'Amount', 'Balance'];

describe('sampath statement: the documented sample', () => {
  it('parses metadata, signed amounts and balances; derives opening and closing', () => {
    expect(
      statementOf(parseSampathStatement('statement.xlsx', writeSampathXlsx(docSpec()).bytes)),
    ).toStrictEqual({
      bankCode: 'sampath',
      format: 'sampath-xlsx-v1',
      account: { kind: 'account_number', value: '100000000001' },
      currency: 'LKR',
      periodStart: '2026-08-01',
      periodEnd: '2026-11-30',
      opening: 20_000,
      closing: 10_015_000,
      openingDerived: true,
      closingDerived: true,
      rows: [
        {
          seq: 0,
          txnDate: '2026-11-02',
          valueDate: null,
          description: 'Fee:Service Charge01-10-2026 TO 31-10-2026',
          amount: -5000,
          balance: 15_000,
        },
        {
          seq: 1,
          txnDate: '2026-11-02',
          valueDate: null,
          description: 'OWN TFR NOV',
          amount: 10_000_000,
          balance: 10_015_000,
        },
        {
          seq: 2,
          txnDate: '2026-11-12',
          valueDate: null,
          description: 'eCom PAYPAL 12345678',
          amount: -30_000,
          balance: 9_985_000,
        },
        {
          seq: 3,
          txnDate: '2026-11-12',
          valueDate: null,
          description: 'eCom/REV PAYPAL 12345678',
          amount: 30_000,
          balance: 10_015_000,
        },
      ],
    } satisfies ParsedStatement);
  });

  it('is sniffed by content, whatever the file name', () => {
    const { bytes } = writeSampathXlsx(docSpec());
    expect(sniffSampathStatement('statement.xlsx', bytes)).toBe(true);
    expect(sniffSampathStatement('download', bytes)).toBe(true);
  });
});

describe('sampath statement: layout variants', () => {
  it('reads label and value in one padded cell', () => {
    const s = statementOf(
      parseSampathStatement('s.xlsx', writeSampathXlsx(docSpec({ layout: 'single-cell' })).bytes),
    );
    expect([s.account.value, s.currency, s.periodStart, s.periodEnd]).toStrictEqual([
      '100000000001',
      'LKR',
      '2026-08-01',
      '2026-11-30',
    ]);
  });

  it('reads Excel dates and numeric amounts', () => {
    const s = statementOf(
      parseSampathStatement('s.xlsx', writeSampathXlsx(docSpec({ numericCells: true })).bytes),
    );
    expect(s.rows.map((r) => [r.txnDate, r.amount, r.balance])).toStrictEqual([
      ['2026-11-02', -5000, 15_000],
      ['2026-11-02', 10_000_000, 10_015_000],
      ['2026-11-12', -30_000, 9_985_000],
      ['2026-11-12', 30_000, 10_015_000],
    ]);
  });

  it('reads numeric cells with float noise exactly (12345.670000000002 is Rs 12,345.67)', () => {
    const bytes = xlsxFromRows([
      [
        ...META,
        HEADER,
        ['02-11-2026', 'A', 'C', 12_345.670000000002, 12_445.67],
        ['03-11-2026', 'B', '', -(0.1 + 0.2), 12_445.37], // -0.30000000000000004
        ['04-11-2026', 'C', 'D', 100, 12_345.37],
      ],
    ]);
    expect(
      statementOf(parseSampathStatement('s.xlsx', bytes)).rows.map((r) => [r.amount, r.balance]),
    ).toStrictEqual([
      [1_234_567, 1_244_567],
      [-30, 1_244_537],
      [-10_000, 1_234_537],
    ]);
  });

  it.each([
    ['more than 1e-6 off a cent', 12_345.671],
    ['half a cent', 12_345.675],
    ['an exponent form', 1e21],
  ])('fails safe on a numeric amount %s', (_what, amount) => {
    const bytes = xlsxFromRows([[...META, HEADER, ['02-11-2026', 'A', 'C', amount, 1_000_000]]]);
    expect(parseSampathStatement('s.xlsx', bytes)).toMatchObject({ ok: false, error: 'bad_row' });
  });

  it('takes the sign from DR/CR when the amount is unsigned', () => {
    const bytes = xlsxFromRows([
      [
        ...META,
        HEADER,
        ['02-11-2026', 'X', 'D', '50.00', ' 150.00'],
        ['03-11-2026', 'Y', 'CR', '25.00', '175.00'],
      ],
    ]);
    expect(statementOf(parseSampathStatement('s.xlsx', bytes)).rows.map((r) => r.amount)).toStrictEqual([
      -5000, 2500,
    ]);
  });

  it('uses the printed sign when there is no DR/CR column', () => {
    const bytes = xlsxFromRows([
      [...META, ['Tran Date', 'Particulars', 'Amount', 'Balance'], ['02-11-2026', 'X', '-50.00', '150.00']],
    ]);
    const s = statementOf(parseSampathStatement('s.xlsx', bytes));
    expect([s.rows[0]?.amount, s.opening]).toStrictEqual([-5000, 20_000]);
  });

  it('derives the period from the rows when the header has none', () => {
    const bytes = xlsxFromRows([
      [
        META[0]!,
        META[1]!,
        META[3]!,
        HEADER,
        ['05-11-2026', 'X', 'D', '-50.00', '150.00'],
        ['20-11-2026', 'Y', 'C', '50.00', '200.00'],
      ],
    ]);
    const s = statementOf(parseSampathStatement('s.xlsx', bytes));
    expect([s.periodStart, s.periodEnd]).toStrictEqual(['2026-11-05', '2026-11-20']);
  });

  it('finds the statement on a later sheet', () => {
    const bytes = xlsxFromRows([
      [['Cover']],
      [...META, HEADER, ['02-11-2026', 'X', 'D', '-50.00', '150.00']],
    ]);
    expect(statementOf(parseSampathStatement('s.xlsx', bytes)).rows).toHaveLength(1);
  });

  it('accepts negative balances and skips blank rows', () => {
    const bytes = xlsxFromRows([[...META, HEADER, [], ['02-11-2026', 'X', 'D', '-500.00', ' -350.00'], []]]);
    const s = statementOf(parseSampathStatement('s.xlsx', bytes));
    expect([s.opening, s.closing]).toStrictEqual([15_000, -35_000]);
  });

  it('reads the same layout saved as CSV', () => {
    const csv = [
      'Sampath Vishwa Internet Banking - Account Statement',
      'Account Number:,100000000001',
      'Statement Period:,01-11-2026 to 30-11-2026',
      'Currency:,LKR',
      'Tran Date,Particulars,DR/CR,Amount,Balance',
      '02-11-2026,Fee:Service Charge01-10-2026 TO 31-10-2026,D,-50.00," 1,150.00"',
    ].join('\n');
    const s = statementOf(parseSampathStatement('s.csv', new TextEncoder().encode(csv)));
    expect([s.rows[0]?.amount, s.rows[0]?.balance, s.rows[0]?.txnDate]).toStrictEqual([
      -5000,
      115_000,
      '2026-11-02',
    ]);
  });
});

describe('sampath statement: errors (never throws)', () => {
  it.each<[string, Uint8Array, string]>([
    ['empty', new Uint8Array(0), 'not_sampath_statement'],
    ['no header row', xlsxFromRows([[['hello', 'world']]]), 'not_sampath_statement'],
    [
      'no account number',
      xlsxFromRows([[META[0]!, META[2]!, META[3]!, HEADER, ['02-11-2026', 'X', 'D', '-50.00', '150.00']]]),
      'no_account_header',
    ],
    [
      'bad currency',
      xlsxFromRows([
        [META[0]!, META[1]!, ['Currency:', 'RUPEES'], HEADER, ['02-11-2026', 'X', 'D', '-50.00', '150.00']],
      ]),
      'bad_header',
    ],
    [
      'missing currency',
      xlsxFromRows([[META[0]!, META[1]!, HEADER, ['02-11-2026', 'X', 'D', '-50.00', '150.00']]]),
      'bad_header',
    ],
    ['no rows', xlsxFromRows([[...META, HEADER]]), 'no_rows'],
    ['bad date', xlsxFromRows([[...META, HEADER, ['31-11-2026', 'X', 'D', '-50.00', '150.00']]]), 'bad_row'],
    [
      'bad amount',
      xlsxFromRows([[...META, HEADER, ['02-11-2026', 'X', 'D', '-5,0.00', '150.00']]]),
      'bad_row',
    ],
    ['missing balance', xlsxFromRows([[...META, HEADER, ['02-11-2026', 'X', 'D', '-50.00', '']]]), 'bad_row'],
    ['bad DR/CR', xlsxFromRows([[...META, HEADER, ['02-11-2026', 'X', 'Q', '-50.00', '150.00']]]), 'bad_row'],
    [
      'row outside the period',
      xlsxFromRows([[...META, HEADER, ['02-12-2026', 'X', 'D', '-50.00', '150.00']]]),
      'row_outside_period',
    ],
    [
      'period end before start',
      xlsxFromRows([
        [
          META[0]!,
          META[1]!,
          ['Statement Period:', '30-11-2026 to 01-11-2026'],
          META[3]!,
          HEADER,
          ['02-11-2026', 'X', 'D', '-50.00', '150.00'],
        ],
      ]),
      'bad_header',
    ],
  ])('%s -> %s', (_name, bytes, error) => {
    expect(parseSampathStatement('s.xlsx', bytes)).toMatchObject({ ok: false, error });
  });

  it('refuses the first 10 bytes of an XLSX quickly (SheetJS would loop forever)', () => {
    const head = writeSampathXlsx(docSpec()).bytes.slice(0, 10);
    expect(parseSampathStatement('s.xlsx', head)).toMatchObject({ ok: false, error: 'unreadable' });
    expect(sniffSampathStatement('s.xlsx', head)).toBe(false);
  });

  it('refuses an XLSX whose compressed data is corrupt (SheetJS would loop forever)', () => {
    const broken = Uint8Array.from(writeSampathXlsx(docSpec()).bytes);
    const view = new DataView(broken.buffer);
    // First block header of the first entry: BFINAL=1, BTYPE=11 (reserved) -> invalid stream.
    const dataStart = 30 + view.getUint16(26, true) + view.getUint16(28, true);
    broken[dataStart] = 7;
    expect(parseSampathStatement('s.xlsx', broken)).toMatchObject({ ok: false, error: 'unreadable' });
  });

  it('refuses legacy binary .xls files', () => {
    const cfb = new Uint8Array(512);
    cfb.set([208, 207, 17, 224, 161, 177, 26, 225]);
    expect(parseSampathStatement('s.xls', cfb)).toMatchObject({ ok: false, error: 'unsupported_format' });
    expect(sniffSampathStatement('s.xls', cfb)).toBe(false);
  });

  it('rejects files over 10 MB', () => {
    expect(parseSampathStatement('big.xlsx', new Uint8Array(10 * 1024 * 1024 + 1))).toMatchObject({
      ok: false,
      error: 'too_large',
    });
  });

  it('does not claim a ComBank CSV', () => {
    const { bytes } = writeComBankCsv({
      accountNumber: '8000000001',
      currency: 'LKR',
      opening: 0,
      rows: [{ txnDate: '2026-11-01', description: 'X', amount: 100 }],
    });
    expect(sniffSampathStatement('s.csv', bytes)).toBe(false);
    expect(parseSampathStatement('s.csv', bytes)).toMatchObject({
      ok: false,
      error: 'not_sampath_statement',
    });
  });

  it('never throws on random bytes', () => {
    assert(
      property(uint8Array({ maxLength: 1500 }), (bytes) => {
        expect(parseSampathStatement('x.xlsx', bytes).ok).toBeTypeOf('boolean');
        expect(sniffSampathStatement('x.xlsx', bytes)).toBeTypeOf('boolean');
      }),
      { numRuns: 300 },
    );
  });

  it('never throws on corrupted XLSX files', () => {
    const { bytes } = writeSampathXlsx(docSpec());
    assert(
      property(
        integer({ min: 0, max: bytes.length - 1 }),
        integer({ min: 0, max: 255 }),
        integer({ min: 1, max: 64 }),
        (at, value, span) => {
          const broken = Uint8Array.from(bytes);
          broken.fill(value, at, at + span);
          expect(parseSampathStatement('x.xlsx', broken).ok).toBeTypeOf('boolean');
        },
      ),
      { numRuns: 200 },
    );
  });

  it('never throws on truncated XLSX files', () => {
    const { bytes } = writeSampathXlsx(docSpec());
    assert(
      property(integer({ min: 0, max: bytes.length }), (length) => {
        expect(parseSampathStatement('x.xlsx', bytes.slice(0, length)).ok).toBeTypeOf('boolean');
      }),
      { numRuns: 100 },
    );
  });
});

describe('sampath statement: writer round-trip', () => {
  const rowArb = record({
    offset: integer({ min: 0, max: 90 }),
    description: constantFrom(
      'POS SAMPLE CAFE                40000001',
      'OWN TFR NOV',
      'Fee: SMS_Alerts_202611_0770000000',
      'ATM SAMPLEBANK MAHARAGAMA',
    ),
    amount: integer({ min: -50_000_000, max: 50_000_000 }).filter((n) => n !== 0),
  });

  it('parses exactly what the writer wrote, and the file is self-consistent', () => {
    assert(
      property(
        integer({ min: -1_000_000, max: 100_000_000 }),
        array(rowArb, { minLength: 1, maxLength: 30 }),
        constantFrom('label-value', 'single-cell'),
        constantFrom(false, true),
        (opening, specs, layout, numericCells) => {
          const rows = specs
            .toSorted((a, b) => a.offset - b.offset)
            .map((r) => ({
              txnDate: addDays('2026-09-01', r.offset),
              description: r.description,
              amount: r.amount,
            }));
          const out = writeSampathXlsx(
            docSpec({
              opening,
              rows,
              periodStart: '2026-09-01',
              periodEnd: '2026-11-30',
              layout,
              numericCells,
            }),
          );
          const s = statementOf(parseSampathStatement('w.xlsx', out.bytes));
          expect([s.opening, s.closing]).toStrictEqual([opening, out.closing]);
          expect(s.rows.map((r) => [r.txnDate, r.amount, r.balance])).toStrictEqual(
            rows.map((r, i) => [r.txnDate, r.amount, out.balances[i]]),
          );
          expect(selfCheck(s)).toStrictEqual({ ok: true });
        },
      ),
      { numRuns: 60 },
    );
  });

  it('writes identical bytes for the same input', () => {
    expect(writeSampathXlsx(docSpec()).bytes).toStrictEqual(writeSampathXlsx(docSpec()).bytes);
  });

  it('is not affected by earlier writes in the same process (SheetJS keeps global format state)', () => {
    const before = writeSampathXlsx(docSpec()).bytes;
    writeSampathXlsx(docSpec({ numericCells: true, layout: 'single-cell' }));
    expect(writeSampathXlsx(docSpec()).bytes).toStrictEqual(before);
  });
});
