/**
 * Reading a file as a table, and the minimised sample the model learns from (docs/learned-formats.md
 * §2.1): no digit leaves Nett.
 */
import { describe, expect, it } from 'vitest';
import { utils, write } from 'xlsx';
import {
  bytesOf,
  CARD_TYPED_CSV,
  SAMPLE_BANK_CSV,
  SIGNED_NEWEST_FIRST_CSV,
  sampleXlsx,
} from '../../src/formats/fixtures/statements.ts';
import {
  maskValues,
  SAMPLE_CELL_CHARS,
  SAMPLE_COLUMNS,
  SAMPLE_DATA_ROWS,
  SAMPLE_ROWS_ABOVE,
  statementSample,
} from '../../src/formats/sample.ts';
import type { StatementSample } from '../../src/formats/sample.ts';
import {
  detectDelimiter,
  isPdf,
  normLabel,
  readSpreadsheetTable,
  rowLabels,
} from '../../src/formats/table.ts';
import type { StatementTable } from '../../src/formats/table.ts';

function tableOf(bytes: Uint8Array): StatementTable {
  const read = readSpreadsheetTable(bytes);
  if (!read.ok) throw new Error(`${read.error}: ${read.detail}`);
  return read.table;
}

function sampleOf(bytes: Uint8Array): StatementSample {
  const sample = statementSample(tableOf(bytes));
  if (sample === null) throw new Error('no sample');
  return sample;
}

/** An XLSX whose first sheet is hidden and holds a decoy table. */
function hiddenFirstSheet(): Uint8Array {
  const decoy = utils.aoa_to_sheet([
    ['DECOY HEADING', 'Amount', 'Balance', 'Note'],
    ['01/11/2026', '1.00', '2.00', 'x'],
  ]);
  const real = utils.aoa_to_sheet([
    ['Date', 'Narration', 'Debit', 'Credit', 'Balance'],
    ['02/11/2026', 'SAMPLE SHOP', '1.00', '', '9.00'],
  ]);
  const book = utils.book_new();
  utils.book_append_sheet(book, decoy, 'Hidden');
  utils.book_append_sheet(book, real, 'Statement');
  book.Workbook = {
    Sheets: [
      { name: 'Hidden', Hidden: 1 },
      { name: 'Statement', Hidden: 0 },
    ],
  };
  const written: unknown = write(book, { type: 'array', bookType: 'xlsx' });
  if (!(written instanceof ArrayBuffer)) throw new TypeError('SheetJS did not write an ArrayBuffer');
  return new Uint8Array(written);
}

function dataCell(column: number): string {
  return column === 0 ? '01/11/2026' : `${'y'.repeat(70)} 1`;
}

/** 15 lines above a 15-column header, then 20 rows of over-long cells. */
function oversizedFile(): Uint8Array {
  const preamble = Array.from({ length: 15 }, (_, i) => `Line ${'x'.repeat(i)}`);
  const header = Array.from({ length: 15 }, (_, i) => `Col${'a'.repeat(i)}`).join(',');
  const data = Array.from({ length: 20 }, () => Array.from({ length: 15 }, (_, i) => dataCell(i)).join(','));
  return bytesOf([...preamble, header, ...data].join('\n'));
}

describe('the 60-character cut', () => {
  it('never cuts a word in two: a name word crossing the cut is left out whole', () => {
    const long = `Paid to ${'B'.repeat(50)} SAMPLEOWNER REST`;
    expect(sampleOf(bytesOf(`${long}\n`)).rows).toStrictEqual([[`Paid to ${'B'.repeat(50)} `]]);
  });
});

describe('readSpreadsheetTable', () => {
  it('reads CSV with commas, semicolons and tabs', () => {
    expect(tableOf(bytesOf(SAMPLE_BANK_CSV)).delimiter).toBe(',');
    expect(tableOf(bytesOf(SIGNED_NEWEST_FIRST_CSV)).delimiter).toBe(';');
    const tabbed = tableOf(bytesOf('Date\tDetails\tAmount\tBalance\n01/11/2026\tSAMPLE\t-1.00\t9.00\n'));
    expect(tabbed.delimiter).toBe('\t');
    expect(tabbed.sheets[0]?.[1]).toStrictEqual(['01/11/2026', 'SAMPLE', '-1.00', '9.00']);
  });

  it('reads XLSX through SheetJS, with numeric cells', () => {
    const table = tableOf(sampleXlsx());
    expect(table.container).toBe('xlsx');
    expect(table.delimiter).toBeNull();
    expect(table.sheets[0]?.[2]).toStrictEqual([
      'Tran Date',
      'Particulars',
      'Withdrawals',
      'Deposits',
      'Balance',
    ]);
    expect(table.sheets[0]?.[3]?.[0]).toBeTypeOf('number');
  });

  it('refuses empty files, PDFs (read elsewhere) and legacy .xls, and never throws', () => {
    expect(readSpreadsheetTable(new Uint8Array())).toMatchObject({ ok: false, error: 'empty' });
    expect(readSpreadsheetTable(bytesOf('%PDF-1.7\n'))).toMatchObject({ ok: false, error: 'unsupported' });
    const cfb = new Uint8Array([208, 207, 17, 224, 161, 177, 26, 225]);
    expect(readSpreadsheetTable(cfb)).toMatchObject({ ok: false, error: 'unsupported' });
    const brokenZip = new Uint8Array([80, 75, 3, 4, 0, 0, 0]);
    expect(readSpreadsheetTable(brokenZip)).toMatchObject({ ok: false, error: 'unreadable' });
  });

  it('detects a PDF by its signature, and keeps comma without three fields anywhere', () => {
    expect(isPdf(bytesOf('%PDF-1.4'))).toBe(true);
    expect(isPdf(bytesOf('PDF-1.4'))).toBe(false);
    expect(detectDelimiter('one line\nanother')).toBe(',');
  });
});

describe('labels', () => {
  it('normalises case, spaces and a trailing colon', () => {
    expect(normLabel('  Opening   Balance : ')).toBe('opening balance');
    expect(rowLabels(['Date', ' Narration ', null, ''])).toStrictEqual(['date', 'narration']);
  });
});

/**
 * Invisible and combining characters, named so a reader can see them: oxfmt writes a string escape
 * out as the bare character.
 */
const ZWJ = String.fromCodePoint(8205); // U+200D zero-width joiner
const ZWSP = String.fromCodePoint(8203); // U+200B zero-width space
const ACUTE = String.fromCodePoint(769); // U+0301 combining acute accent
const AELA_PILLA = String.fromCodePoint(3535); // U+0DCF Sinhala vowel sign aa, a mark

/** `mask` once per character (code point) of `word`: what maskValues makes of a whole word. */
function all(mask: '#' | '@', word: string): string {
  return word.replaceAll(/./gsu, mask);
}

/** English months and weekdays with their short forms, written out here independently of sample.ts. */
function englishNames(): string[] {
  return [
    ['January', 'Jan'],
    ['February', 'Feb'],
    ['March', 'Mar'],
    ['April', 'Apr'],
    ['May'],
    ['June', 'Jun'],
    ['July', 'Jul'],
    ['August', 'Aug'],
    ['September', 'Sep', 'Sept'],
    ['October', 'Oct'],
    ['November', 'Nov'],
    ['December', 'Dec'],
    ['Monday', 'Mon'],
    ['Tuesday', 'Tue', 'Tues'],
    ['Wednesday', 'Wed', 'Weds'],
    ['Thursday', 'Thu', 'Thur', 'Thurs'],
    ['Friday', 'Fri'],
    ['Saturday', 'Sat'],
    ['Sunday', 'Sun'],
  ].flat();
}

/** Gregorian months as written in Sri Lanka (two spellings of June and July), then the weekdays. */
function sinhalaNames(): string[] {
  return [
    'ජනවාරි',
    'පෙබරවාරි',
    'මාර්තු',
    `අප්${ZWJ}රේල්`,
    'මැයි',
    'ජූනි',
    'ජුනි',
    'ජූලි',
    'ජුලි',
    'අගෝස්තු',
    'සැප්තැම්බර්',
    'ඔක්තෝබර්',
    'නොවැම්බර්',
    'දෙසැම්බර්',
    'ඉරිදා',
    'සඳුදා',
    'අඟහරුවාදා',
    'බදාදා',
    `බ්${ZWJ}රහස්පතින්දා`,
    'සිකුරාදා',
    'සෙනසුරාදා',
  ];
}

/** Months (with the Sri Lankan spellings of February, August and October), weekdays short and full. */
function tamilNames(): string[] {
  return [
    'ஜனவரி',
    'பிப்ரவரி',
    'பெப்ரவரி',
    'மார்ச்',
    'ஏப்ரல்',
    'மே',
    'ஜூன்',
    'ஜூலை',
    'ஆகஸ்ட்',
    'ஓகஸ்ட்',
    'செப்டம்பர்',
    'அக்டோபர்',
    'ஒக்டோபர்',
    'நவம்பர்',
    'டிசம்பர்',
    'ஞாயிறு',
    'ஞாயிற்றுக்கிழமை',
    'திங்கள்',
    'திங்கட்கிழமை',
    'செவ்வாய்',
    'செவ்வாய்க்கிழமை',
    'புதன்',
    'புதன்கிழமை',
    'வியாழன்',
    'வியாழக்கிழமை',
    'வெள்ளி',
    'வெள்ளிக்கிழமை',
    'சனி',
    'சனிக்கிழமை',
  ];
}

describe('maskValues', () => {
  it('masks numbers in every script, fractions and circled numbers included', () => {
    expect(maskValues('²①௰½')).toBe('####');
  });

  it('masks month and weekday names, so a date sends no value at all', () => {
    expect(maskValues('03-Nov-2026')).toBe('##-@@@-####');
    expect(maskValues('Monday 3 November')).toBe('@@@@@@ # @@@@@@@@');
    expect(maskValues('Sept 30, Thurs')).toBe('@@@@ ##, @@@@@');
    expect(maskValues('SAMPLE SUNSHINE STORES')).toBe('SAMPLE SUNSHINE STORES');
  });

  it('replaces every digit, any script, keeping the shape', () => {
    expect(maskValues('03/12/2026')).toBe('##/##/####');
    expect(maskValues('-1,250.00 DR')).toBe('-#,###.## DR');
    expect(maskValues('A/C ****4321')).toBe('A/C ****####');
    expect(maskValues('１２٣')).toBe('###');
  });

  it.each(englishNames().flatMap((name) => [name, name.toUpperCase(), name.toLowerCase()]))(
    'masks the English month or weekday %s, alone and in a sentence',
    (word) => {
      expect(maskValues(word)).toBe(all('@', word));
      expect(maskValues(`Paid on ${word}.`)).toBe(`Paid on ${all('@', word)}.`);
    },
  );

  it.each(sinhalaNames())('masks the Sinhala month or weekday %s, alone and in a date', (name) => {
    expect(maskValues(name)).toBe(all('@', name));
    expect(maskValues(`2026 ${name} 03`)).toBe(`#### ${all('@', name)} ##`);
  });

  it.each(tamilNames())('masks the Tamil month or weekday %s, alone and in a date', (name) => {
    expect(maskValues(name)).toBe(all('@', name));
    expect(maskValues(`03 ${name} 2026`)).toBe(`## ${all('@', name)} ####`);
  });

  it.each([`අප්${ZWJ}රේල්`, `බ්${ZWJ}රහස්පතින්දා`])(
    'masks the Sinhala %s with or without its zero-width joiner',
    (name) => {
      const bare = name.replace(ZWJ, '');
      expect(bare).not.toBe(name);
      expect(maskValues(name)).toBe(all('@', name));
      expect(maskValues(bare)).toBe(all('@', bare));
    },
  );

  it.each(['නොවැම්බර්', 'අගෝස්තු', 'ඔක්තෝබර්', 'அக்டோபர்', 'ஒக்டோபர்'])(
    'masks %s written with decomposed vowel signs',
    (name) => {
      const decomposed = name.normalize('NFD');
      expect(decomposed).not.toBe(name);
      expect(maskValues(decomposed)).toBe(all('@', decomposed));
    },
  );

  it.each([
    'Mayor',
    'Monsoon',
    'Marketing',
    'Decimal',
    'Sunshine',
    'Fridays',
    // Tamil words that start with மே (May): manager, west.
    'மேலாளர்',
    'மேற்கு',
    // A combining mark is part of the word, before or after the name.
    `e${ACUTE}May`,
    `May${ACUTE}`,
    `ජූලි${AELA_PILLA}`,
  ])('leaves %s: a name is masked only as a whole word, a letter or mark on either side ends it', (word) => {
    expect(maskValues(word)).toBe(word);
  });

  it.each([
    ['03_Nov_2026', '##_@@@_####'],
    ['03.Nov.2026', '##.@@@.####'],
    ['statement_ජනවාරි_2026', `statement_${all('@', 'ජනවාරි')}_####`],
    ['நவம்பர்.03', `${all('@', 'நவம்பர்')}.##`],
  ])('finds a name between underscores or dots, in any script: %s is %s', (text, masked) => {
    expect(maskValues(text)).toBe(masked);
  });

  it.each([
    ['FT1234ABCD', '##########'],
    ['REF:AB12CD', 'REF:######'],
    ['03Nov2026', '#########'],
    ['1,250.00', '#,###.##'],
    ['LKR1,250.00', '####,###.##'],
    ['03-Nov-2026', '##-@@@-####'],
    ['ජනවාරි03', all('#', 'ජනවාරි03')],
    ['நவம்பர்௩', all('#', 'நவம்பர்௩')],
    // A word ends at a space, punctuation or a symbol, never at an invisible joiner.
    [`අප්${ZWJ}රේල්2026`, all('#', `අප්${ZWJ}රේල්2026`)],
    [`AB${ZWSP}12`, '#####'],
    ['FT/2026/ABC', 'FT/####/ABC'],
  ])('masks the whole of a word with a number in it, keeping separators: %s is %s', (text, masked) => {
    expect(maskValues(text)).toBe(masked);
  });

  it.each([
    ['Contact help.desk@samplebank.lk today', 'Contact # today'],
    ['E-mail:may.sample+2026@example.com.', 'E-mail:#.'],
    ['kamal_sample@example.lk, nimal-sample@mail.example.lk', '#, #'],
    ['සමන්.සාම්පල@උදාහරණ.ලංකා', '#'],
    // Not an address: an '@' alone stays.
    ['Rate @ 5%', 'Rate @ #%'],
  ])('masks an email address whole, first, as one # and no @: %s is %s', (text, masked) => {
    expect(maskValues(text)).toBe(masked);
  });

  it('masks a long cell in one pass, whatever it holds', () => {
    const long = 'a.'.repeat(50_000);
    expect(maskValues(long)).toBe(long);
    expect(maskValues(`${'b'.repeat(100_000)}1`)).toBe('#'.repeat(100_001));
  });
});

/** A synthetic statement with Sinhala and Tamil dates, a reference and an email address. */
function sinhalaTamilSample(): StatementSample {
  const csv = [
    'Sample Lanka Bank,Statement',
    'E-mail:,sample.owner@example.lk',
    'Statement Period:,01 නොවැම්බර් 2026 - 30 නොවැම්බර් 2026',
    'Date,Narration,Debit,Credit,Balance',
    '03 නොවැම්බර් 2026,SAMPLE GROCER,"1,250.00",,"9,000.00"',
    `සඳුදා 05 අප්${ZWJ}රේල් 2026,SAMPLE CAFE FT1234ABCD,250.00,,"8,750.00"`,
    '06 அக்டோபர் 2026 வெள்ளிக்கிழமை,SAMPLE SHOP,500.00,,"8,250.00"',
    '07_ජූලි_2026,SAMPLE TELCO,100.00,,"8,150.00"',
  ].join('\n');
  return sampleOf(bytesOf(csv));
}

describe('statementSample', () => {
  it('sends the rows above the table, the header and the first rows, with no digit', () => {
    const { rows } = sampleOf(bytesOf(SAMPLE_BANK_CSV));
    expect(rows[6]?.slice(0, 6)).toStrictEqual([
      'Date',
      'Value Date',
      'Narration',
      'Debit',
      'Credit',
      'Balance',
    ]);
    expect(rows[7]?.slice(0, 6)).toStrictEqual([
      '##/##/####',
      '##/##/####',
      'SAMPLE GROCER COLOMBO',
      '#,###.##',
      '',
      '##,###.##',
    ]);
    expect(rows.flat().join(' ')).not.toMatch(/\d/u);
  });

  it('finds the transactions header, not a summary label row above it', () => {
    const combankLike = [
      'Account Number,Currency,Opening Balance,Deposits,Withdrawals,Closing Balance',
      '"8000000001","LKR","12,000.00","80,000.00","50,000.00","42,000.00"',
      '',
      'Transaction Date,Effective Date,Description,Payments,Receipts,Balance',
      '03 Aug 2026,03 Aug 2026,SAMPLE FOOD APP,"1,000.00",0.00,"11,000.00"',
      '04 Aug 2026,04 Aug 2026,SAMPLE SHOP,"1,000.00",0.00,"10,000.00"',
    ].join('\n');
    const sample = sampleOf(bytesOf(combankLike));
    expect(sample.rows[2]?.[0]).toBe('Transaction Date');
    expect(sample.rowIndex[2]).toBe(3);
  });

  it('sends at most as many rows without a heading as with one (19)', () => {
    const lines = Array.from({ length: 30 }, (_, i) => `note ${'z'.repeat(i)},1`).join('\n');
    expect(sampleOf(bytesOf(lines)).rows).toHaveLength(SAMPLE_ROWS_ABOVE + 1 + SAMPLE_DATA_ROWS);
  });

  it('never samples or matches a hidden sheet', () => {
    const table = tableOf(hiddenFirstSheet());
    expect(table.sheets).toHaveLength(1);
    expect(sampleOf(hiddenFirstSheet()).rows.flat()).not.toContain('DECOY HEADING');
  });

  it('caps rows above, rows after, columns and cell length', () => {
    const { rows } = sampleOf(oversizedFile());
    expect(rows).toHaveLength(SAMPLE_ROWS_ABOVE + 1 + SAMPLE_DATA_ROWS);
    expect(Math.max(...rows.map((r) => r.length))).toBe(SAMPLE_COLUMNS);
    expect(Math.max(...rows.flat().map((c) => c.length))).toBe(SAMPLE_CELL_CHARS);
  });

  it('falls back to the first rows when nothing looks like a header, and is null for an empty table', () => {
    expect(sampleOf(bytesOf('just,one\n1,2\n')).rows).toStrictEqual([
      ['just', 'one'],
      ['#', '#'],
    ]);
    expect(
      statementSample({
        container: 'csv',
        delimiter: ',',
        date1904: false,
        sheets: [[['']]],
        reader: null,
        pdf: null,
      }),
    ).toBeNull();
  });

  it('samples XLSX numbers and serial dates masked', () => {
    const sample = sampleOf(sampleXlsx());
    expect(sample.container).toBe('xlsx');
    expect(sample.rows[3]).toStrictEqual(['#####', 'BALANCE B/F', '', '', '####']);
    expect(sample.rows[1]).toStrictEqual(['Account No', '##########', '', '', '']);
  });

  it('masks a Sinhala and Tamil statement’s dates, reference and email address, keeping its layout', () => {
    const { rows } = sinhalaTamilSample();
    expect({
      email: rows[1]?.slice(0, 2),
      header: rows[3],
      sinhalaDate: rows[4]?.slice(0, 2),
      weekdayAndJoiner: rows[5]?.slice(0, 2),
      tamilDate: rows[6]?.[0],
      underscored: rows[7]?.[0],
    }).toStrictEqual({
      email: ['E-mail:', '#'],
      header: ['Date', 'Narration', 'Debit', 'Credit', 'Balance'],
      sinhalaDate: [`## ${all('@', 'නොවැම්බර්')} ####`, 'SAMPLE GROCER'],
      weekdayAndJoiner: [`${all('@', 'සඳුදා')} ## ${all('@', `අප්${ZWJ}රේල්`)} ####`, 'SAMPLE CAFE ##########'],
      tamilDate: `## ${all('@', 'அக்டோபர்')} #### ${all('@', 'வெள்ளிக்கிழமை')}`,
      underscored: `##_${all('@', 'ජූලි')}_####`,
    });
  });

  it('sends no month or day name, number, joiner or part of an email address from that statement', () => {
    const sent = sinhalaTamilSample().rows.flat().join('\n');
    const names = [...englishNames(), ...sinhalaNames(), ...tamilNames()].map((n) => n.replaceAll(ZWJ, ''));
    expect(sent).not.toMatch(/\p{N}/u);
    expect(sent).not.toMatch(/sample\.owner|example\.lk/u);
    expect(sent).not.toContain(ZWJ);
    expect(names.filter((name) => sent.normalize('NFC').includes(name))).toStrictEqual([]);
  });

  it('keeps a card statement’s Dr/Cr words and masks its card number', () => {
    const sample = sampleOf(bytesOf(CARD_TYPED_CSV));
    expect(sample.rows[4]?.[3]).toBe('Dr');
    expect(sample.rows[1]?.[1]).toBe('XXXX XXXX XXXX ####');
  });
});
