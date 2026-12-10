/**
 * A PDF's text layer into one sheet of rows and cells (docs/learned-formats.md §7.1), on positioned
 * items without any PDF: columns from the table's own heading, page furniture, straddles and
 * repeated page totals. Every statement here is synthetic.
 */
import { describe, expect, it } from 'vitest';
import { pdfSheet } from '../../src/formats/pdf-table.ts';
import type { PlacedPage, PlacedText } from '../../src/formats/pdf-table.ts';

const SIZE = 10;
/** About Helvetica's average advance at 10 pt: enough to place items the way a producer would. */
const CHAR = 5;

function text(x: number, y: number, value: string, opts: Partial<PlacedText> = {}): PlacedText {
  return { text: value, x, y, width: value.length * CHAR, fontSize: SIZE, rotated: false, ...opts };
}

/** A right-aligned item ending at `right`, as amounts are printed. */
function amount(right: number, y: number, value: string): PlacedText {
  return text(right - value.length * CHAR, y, value);
}

const COLS = { date: 40, description: 110, out: 330, in: 410, balance: 500 };

/** Sinhala April and Thursday, each with the zero-width joiner (U+200D) banks print inside it. */
const SINHALA_APRIL = 'අප්\u200Dරේල්';
const SINHALA_THURSDAY = 'බ්\u200Dරහස්පතින්දා';

function heading(y: number): PlacedText[] {
  return [
    text(COLS.date, y, 'Date'),
    text(COLS.description, y, 'Description'),
    text(300, y, 'Debit'),
    text(380, y, 'Credit'),
    text(460, y, 'Balance'),
  ];
}

function payment(
  y: number,
  cells: { date: string; text: string; out?: string; in?: string; balance?: string },
) {
  return [
    text(COLS.date, y, cells.date),
    text(COLS.description, y, cells.text),
    ...(cells.out === undefined ? [] : [amount(COLS.out, y, cells.out)]),
    ...(cells.in === undefined ? [] : [amount(COLS.in, y, cells.in)]),
    ...(cells.balance === undefined ? [] : [amount(COLS.balance, y, cells.balance)]),
  ];
}

function page(items: PlacedText[]): PlacedPage {
  return { width: 595, height: 842, items };
}

const ADDRESS = (y: number) => [
  text(40, y, 'Lanka Sample Bank PLC'),
  text(40, y + 12, '1 Sample Road, Colombo'),
];

describe('one page', () => {
  it('cuts lines into the heading’s columns, keeping a blank money-out cell blank', () => {
    const sheet = pdfSheet([
      page([
        ...ADDRESS(40),
        text(40, 80, 'Account Number: 1000222333'),
        ...heading(120),
        ...payment(135, { date: '02/11/2026', text: 'SAMPLE GROCER', out: '1,250.00', balance: '23,750.00' }),
        ...payment(150, { date: '05/11/2026', text: 'SALARY', in: '150,000.00', balance: '173,750.00' }),
      ]),
    ]);
    expect(sheet.rows).toStrictEqual([
      ['Lanka Sample Bank PLC'],
      ['1 Sample Road, Colombo'],
      ['Account Number: 1000222333'],
      ['Date', 'Description', 'Debit', 'Credit', 'Balance'],
      ['02/11/2026', 'SAMPLE GROCER', '1,250.00', '', '23,750.00'],
      ['05/11/2026', 'SALARY', '', '150,000.00', '173,750.00'],
    ]);
    expect(sheet.headingRow).toBe(3);
    expect(sheet.pageStarts).toStrictEqual([0]);
    expect(sheet.unclearRows).toStrictEqual([]);
  });

  it('joins a two-line heading and a group heading into one row of labels', () => {
    const sheet = pdfSheet([
      page([
        text(40, 100, 'Txn'),
        text(90, 100, 'Value'),
        text(315, 100, 'Amount (LKR)', { width: 80 }),
        text(40, 112, 'Date'),
        text(90, 112, 'Date'),
        text(150, 112, 'Description'),
        text(300, 112, 'Debit'),
        text(380, 112, 'Credit'),
        text(460, 112, 'Balance'),
        text(40, 127, '02/11/2026'),
        text(90, 127, '02/11/2026'),
        text(150, 127, 'SAMPLE GROCER'),
        amount(COLS.out, 127, '1,250.00'),
        amount(COLS.balance, 127, '23,750.00'),
      ]),
    ]);
    expect(sheet.rows[0]).toStrictEqual([
      'Txn Date',
      'Value Date',
      'Description',
      'Amount (LKR) Debit',
      'Amount (LKR) Credit',
      'Balance',
    ]);
    expect(sheet.rows[1]).toStrictEqual([
      '02/11/2026',
      '02/11/2026',
      'SAMPLE GROCER',
      '1,250.00',
      '',
      '23,750.00',
    ]);
  });

  it('places a number by its right edge, so a wide amount under a narrow heading is not a straddle', () => {
    const sheet = pdfSheet([
      page([
        text(40, 100, 'Date'),
        text(110, 100, 'Description'),
        text(320, 100, 'Dr'),
        text(400, 100, 'Cr'),
        text(470, 100, 'Balance'),
        text(40, 115, '02/11/2026'),
        text(110, 115, 'SAMPLE GROCER'),
        amount(330, 115, '1,234,250.00'),
        amount(505, 115, '23,750.00'),
      ]),
    ]);
    expect(sheet.rows[1]).toStrictEqual(['02/11/2026', 'SAMPLE GROCER', '1,234,250.00', '', '23,750.00']);
    expect(sheet.unclearRows).toStrictEqual([]);
  });

  it('marks a line unclear when a number ends within 2 points of a column edge', () => {
    // Debit and Credit headings make an edge halfway between them, at x = 352.5.
    const sheet = pdfSheet([
      page([...heading(100), text(COLS.date, 115, '02/11/2026'), amount(353, 115, '1,250.00')]),
    ]);
    expect(sheet.unclearRows).toStrictEqual([1]);
  });

  it('marks a line unclear when text lies a quarter across a column edge', () => {
    const sheet = pdfSheet([
      page([...heading(100), text(COLS.date, 115, '02/11/2026'), text(200, 115, 'A LONG DESCRIPTION')]),
    ]);
    expect(sheet.unclearRows).toStrictEqual([1]);
  });

  it('reads text drawn twice for fake bold once', () => {
    const sheet = pdfSheet([
      page([
        ...heading(100),
        ...payment(115, { date: '02/11/2026', text: 'SAMPLE GROCER', out: '1,250.00', balance: '23,750.00' }),
        text(COLS.description + 0.3, 115, 'SAMPLE GROCER'),
      ]),
    ]);
    expect(sheet.rows[1]).toStrictEqual(['02/11/2026', 'SAMPLE GROCER', '1,250.00', '', '23,750.00']);
  });

  it('leaves out rotated text, text under 2 points and text outside the page', () => {
    const sheet = pdfSheet([
      page([
        text(200, 400, 'COPY', { rotated: true }),
        text(40, 60, 'tiny print', { fontSize: 1.5 }),
        text(700, 60, 'off the page'),
        text(40, 900, 'below the page'),
        ...heading(100),
      ]),
    ]);
    expect(sheet.rows).toStrictEqual([['Date', 'Description', 'Debit', 'Credit', 'Balance']]);
  });

  it.each(['Page 1 of 1', '1/1', '- 1 -', 'Page 1'])(
    'drops a page number alone on a one-page file: %s',
    (footer) => {
      const sheet = pdfSheet([page([...heading(100), text(280, 800, footer)])]);
      expect(sheet.rows).toStrictEqual([['Date', 'Description', 'Debit', 'Credit', 'Balance']]);
      expect(sheet.dropped).toStrictEqual([{ page: 0, afterRow: 0, couldHidePayment: false }]);
    },
  );

  it('gives the same rows whatever order the items come in', () => {
    const items = [
      ...ADDRESS(40),
      ...heading(120),
      ...payment(135, { date: '02/11/2026', text: 'SAMPLE GROCER', out: '1,250.00', balance: '23,750.00' }),
      ...payment(150, { date: '05/11/2026', text: 'SALARY', in: '150,000.00', balance: '173,750.00' }),
    ];
    const expected = pdfSheet([page(items)]);
    for (let seed = 1; seed <= 20; seed += 1) {
      const shuffled = items
        .map((item, i) => ({ item, key: (i * 7919 + seed * 104_729) % 997 }))
        .toSorted((a, b) => a.key - b.key)
        .map((x) => x.item);
      expect(pdfSheet([page(shuffled)])).toStrictEqual(expected);
    }
  });
});

function rowsOn(n: number): PlacedText[] {
  const day = String(n * 3).padStart(2, '0');
  return [
    ...payment(160, {
      date: `${day}/11/2026`,
      text: `SAMPLE SHOP ${n}`,
      out: '1,000.00',
      balance: `${30 - n},000.00`,
    }),
    ...payment(175, {
      date: `${day}/11/2026`,
      text: `SAMPLE CAFE ${n}`,
      out: '500.00',
      balance: `${30 - n - 1},500.00`,
    }),
  ];
}

function threePages(opts: { repeatHeading: boolean; footer: (n: number) => string }): PlacedPage[] {
  return [1, 2, 3].map((n) =>
    page([
      ...ADDRESS(40),
      ...(n === 1 || opts.repeatHeading ? heading(140) : []),
      ...rowsOn(n),
      text(40, 790, 'Generated on 01/12/2026 10:32'),
      text(40, 805, 'Prepared by'),
      text(200, 805, 'Checked by'),
      text(360, 805, 'Approved'),
      text(260, 820, opts.footer(n)),
    ]),
  );
}

describe('furniture and labels found by real statements', () => {
  it('drops an address line whose number is page 1’s number, on the pages after the first', () => {
    const pages = [1, 2].map(() =>
      page([
        text(40, 52, '1 Sample Road, Colombo'),
        ...heading(100),
        ...payment(115, { date: '02/11/2026', text: 'SHOP', out: '1,000.00', balance: '9,000.00' }),
      ]),
    );
    const sheet = pdfSheet(pages);
    expect(sheet.rows.filter((r) => r[0] === '1 Sample Road, Colombo')).toHaveLength(1);
  });

  it('reads a label spanning two columns on a line with no date, without holding it', () => {
    const sheet = pdfSheet([
      page([
        ...heading(100),
        text(COLS.date, 115, 'Closing Balance:', { width: 120 }),
        amount(COLS.balance, 115, '9,000.00'),
      ]),
    ]);
    expect(sheet.unclearRows).toStrictEqual([]);
  });
});

describe('several pages', () => {
  it('keeps the heading on every page and drops the address block, the dated footer and page numbers', () => {
    const sheet = pdfSheet(threePages({ repeatHeading: true, footer: (n) => `Page ${n} of 3` }));
    const header = ['Date', 'Description', 'Debit', 'Credit', 'Balance'];
    expect(sheet.rows).toStrictEqual([
      ['Lanka Sample Bank PLC'],
      ['1 Sample Road, Colombo'],
      header,
      ['03/11/2026', 'SAMPLE SHOP 1', '1,000.00', '', '29,000.00'],
      ['03/11/2026', 'SAMPLE CAFE 1', '500.00', '', '28,500.00'],
      header,
      ['06/11/2026', 'SAMPLE SHOP 2', '1,000.00', '', '28,000.00'],
      ['06/11/2026', 'SAMPLE CAFE 2', '500.00', '', '27,500.00'],
      header,
      ['09/11/2026', 'SAMPLE SHOP 3', '1,000.00', '', '27,000.00'],
      ['09/11/2026', 'SAMPLE CAFE 3', '500.00', '', '26,500.00'],
    ]);
    expect(sheet.headingRow).toBe(2);
    expect(sheet.pageStarts).toStrictEqual([0, 5, 8]);
    // Page 1's footer lines go after its last payment, pages 2 and 3 lose their address too.
    expect(sheet.dropped.filter((d) => d.page === 0).every((d) => d.afterRow === 4)).toBe(true);
    expect(sheet.dropped.at(-1)).toStrictEqual({ page: 2, afterRow: 10, couldHidePayment: false });
  });

  it('cuts a later page’s payments above a heading of its own into the table’s columns', () => {
    // Page 2 continues the table, then prints a "Summary" with a heading of its own: the payment
    // above it keeps its blank debit, so its credit stays a credit.
    const first = page([
      ...heading(100),
      ...payment(115, { date: '02/11/2026', text: 'SHOP', out: '1,000.00', balance: '9,000.00' }),
      ...payment(130, { date: '03/11/2026', text: 'CAFE', out: '500.00', balance: '8,500.00' }),
    ]);
    const second = page([
      ...payment(115, { date: '05/11/2026', text: 'SALARY', in: '2,000.00', balance: '10,500.00' }),
      text(40, 200, 'Summary'),
      text(200, 200, 'Money out'),
      text(380, 200, 'Money in'),
      text(40, 215, 'November'),
      amount(260, 215, '1,500.00'),
      amount(430, 215, '2,000.00'),
    ]);
    const sheet = pdfSheet([first, second]);
    expect(sheet.rows.find((r) => r[1] === 'SALARY')).toStrictEqual([
      '05/11/2026',
      'SALARY',
      '',
      '2,000.00',
      '10,500.00',
    ]);
  });

  it('drops the repeated top block and footers when the heading is printed only once', () => {
    const sheet = pdfSheet(threePages({ repeatHeading: false, footer: (n) => `Page ${n}/3` }));
    expect(sheet.rows.slice(5)).toStrictEqual([
      ['06/11/2026', 'SAMPLE SHOP 2', '1,000.00', '', '28,000.00'],
      ['06/11/2026', 'SAMPLE CAFE 2', '500.00', '', '27,500.00'],
      ['09/11/2026', 'SAMPLE SHOP 3', '1,000.00', '', '27,000.00'],
      ['09/11/2026', 'SAMPLE CAFE 3', '500.00', '', '26,500.00'],
    ]);
    // Page 1's address block comes before the heading and stays; every repeat and footer goes.
    expect(sheet.rows.slice(0, 2)).toStrictEqual([['Lanka Sample Bank PLC'], ['1 Sample Road, Colombo']]);
    expect(sheet.rows.slice(2).flat().join(' ')).not.toMatch(/Generated|Prepared|Sample Road|Lanka|Page/u);
  });

  it('chooses the table heading past a cover page, and keeps the labels before it', () => {
    const cover = page([
      text(40, 60, 'Statement of Account'),
      text(40, 100, 'Account No'),
      text(200, 100, 'Currency'),
      text(360, 100, 'Period'),
      text(40, 112, '1000222333'),
      text(200, 112, 'LKR'),
      text(360, 112, '01/11/2026 to 30/11/2026'),
    ]);
    const second = page([
      text(40, 40, 'Opening Balance: 30,000.00'),
      ...heading(80),
      ...payment(95, { date: '03/11/2026', text: 'SAMPLE SHOP', out: '1,000.00', balance: '29,000.00' }),
      ...payment(110, { date: '04/11/2026', text: 'SAMPLE CAFE', out: '500.00', balance: '28,500.00' }),
    ]);
    const sheet = pdfSheet([cover, second]);
    expect(sheet.headingRow).toBe(4);
    expect(sheet.rows.slice(0, 5)).toStrictEqual([
      ['Statement of Account'],
      ['Account No', 'Currency', 'Period'],
      ['1000222333', 'LKR', '01/11/2026 to 30/11/2026'],
      ['Opening Balance: 30,000.00'],
      ['Date', 'Description', 'Debit', 'Credit', 'Balance'],
    ]);
  });

  it('marks a total printed at the bottom of every page as a repeated page total, not furniture', () => {
    const pages = [1, 2].map((n) =>
      page([
        ...heading(100),
        ...payment(115, {
          date: `0${n}/11/2026`,
          text: 'SAMPLE SHOP',
          out: `${n},000.00`,
          balance: '9,000.00',
        }),
        text(COLS.date, 130, 'Total for page'),
        amount(COLS.out, 130, `${n},000.00`),
      ]),
    );
    const sheet = pdfSheet(pages);
    expect(sheet.pageTotalRows).toStrictEqual([2, 5]);
    expect(sheet.rows[2]).toStrictEqual(['Total for page', '', '1,000.00', '', '']);
  });

  it('keeps two payment lines at the same height on two pages that differ only in their dates', () => {
    // Whole amounts with no separators aren't amount-shaped, so only the unmasked text tells them
    // apart: compared masked, they would be twins and both dropped.
    const pages = ['03/11/2026', '09/11/2026'].map((date) =>
      page([
        ...heading(100),
        text(COLS.date, 115, date),
        text(COLS.description, 115, 'ATM'),
        amount(COLS.out, 115, '5000'),
      ]),
    );
    const sheet = pdfSheet(pages);
    expect(sheet.rows.filter((r) => r[1] === 'ATM').map((r) => r[0])).toStrictEqual([
      '03/11/2026',
      '09/11/2026',
    ]);
    expect(sheet.dropped).toStrictEqual([]);
  });

  it('keeps payments whose dates hold their own page number, at the same height on every page', () => {
    // Only a standalone page number ("5", "5/6", "Page 5 of 6") is set aside: "5/11/2026" on page 5
    // and "6/11/2026" on page 6 are different lines, not one footer.
    const pages = [1, 2, 3, 4, 5, 6].map((n) =>
      page([...heading(100), ...payment(115, { date: `${n}/11/2026`, text: 'Standing order', out: '150' })]),
    );
    const sheet = pdfSheet(pages);
    expect(sheet.rows.filter((r) => r[1] === 'Standing order').map((r) => r[0])).toStrictEqual(
      [1, 2, 3, 4, 5, 6].map((n) => `${n}/11/2026`),
    );
    expect(sheet.dropped).toStrictEqual([]);
  });

  it.each([
    ['the day before the month', (n: number) => `${n} Nov 2026`],
    ['the month before the day', (n: number) => `Nov ${n} 2026`],
    // Sinhala April and Thursday as banks print them, with a zero-width joiner inside the word.
    ['the day before Sinhala April, joiner and all', (n: number) => `${n} ${SINHALA_APRIL} 2026`],
    ['Sinhala April, joiner and all, before the day', (n: number) => `${SINHALA_APRIL} ${n} 2026`],
    ['Sinhala Thursday, joiner and all, before the day', (n: number) => `${SINHALA_THURSDAY} ${n}`],
  ])('keeps payments whose dates hold their own page number beside a date name: %s', (_, date) => {
    // "5 Nov 2026" on page 5 is a date, not a page number: the digit run stands inside a date. The
    // date is as narrow as a producer sets it (Sinhala vowel signs and the joiner take no width), so
    // it stays in its column instead of touching the description.
    const pages = [1, 2, 3, 4, 5, 6].map((n) =>
      page([
        ...heading(100),
        text(COLS.date, 115, date(n), { width: 60 }),
        text(COLS.description, 115, 'Standing order'),
        amount(COLS.out, 115, '150'),
      ]),
    );
    const sheet = pdfSheet(pages);
    expect(sheet.rows.filter((r) => r[1] === 'Standing order').map((r) => r[0])).toStrictEqual(
      [1, 2, 3, 4, 5, 6].map((n) => date(n)),
    );
  });

  it('still sets aside a page number written n/m, or Page n of m, inside a repeated line', () => {
    const pages = [1, 2].map((n) =>
      page([
        ...heading(100),
        ...payment(115, { date: '02/11/2026', text: 'SHOP', out: '1,000.00', balance: '9,000.00' }),
        text(40, 800, `Sample Bank statement ${n}/2`),
        text(300, 800, `Page ${n} of 2`),
      ]),
    );
    const sheet = pdfSheet(pages);
    expect(sheet.rows.some((r) => r.join(' ').includes('Sample Bank statement'))).toBe(false);
  });

  it('drops a payment that is identical on two pages, and reports it', () => {
    // A whole amount with no separators and no balance: nothing tells the two apart.
    const pages = [1, 2].map(() =>
      page([
        ...heading(100),
        text(COLS.date, 115, '02/11/2026'),
        text(COLS.description, 115, 'ATM'),
        amount(COLS.out, 115, '5000'),
      ]),
    );
    const sheet = pdfSheet(pages);
    expect(sheet.rows.filter((r) => r[1] === 'ATM')).toStrictEqual([]);
    expect(sheet.dropped).toStrictEqual([
      { page: 0, afterRow: 0, couldHidePayment: true },
      { page: 1, afterRow: 1, couldHidePayment: true },
    ]);
  });
});
