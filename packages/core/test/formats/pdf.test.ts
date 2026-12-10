/**
 * Reading a PDF statement's text layer (docs/learned-formats.md §7.1, §7.2, §10), on synthetic PDFs
 * written by the tests: what a page is, scans and hidden text refused, locked files, limits
 * checked before any page is read, and words planted where Nett must never look.
 */
import { describe, expect, it } from 'vitest';
import { decideSoFar, pageKind, readPdfTable } from '../../src/formats/pdf.ts';
import type { PageKind, PdfTableRead } from '../../src/formats/pdf.ts';
import { writePdf } from './support/pdf-writer.ts';
import type { PageSpec, Picture, TextRun } from './support/pdf-writer.ts';

const t = (text: string, x: number, y: number, extra: Partial<TextRun> = {}): TextRun => ({
  text,
  x,
  y,
  ...extra,
});

const HEADING = [
  t('Date', 40, 120),
  t('Description', 110, 120),
  t('Debit', 300, 120),
  t('Credit', 380, 120),
  t('Balance', 460, 120),
];

function row(y: number, cells: { date: string; text: string; out: string; balance: string }): TextRun[] {
  const { date, text, out, balance } = cells;
  return [
    t(date, 40, y),
    t(text, 110, y),
    t(out, 330 - out.length * 5, y),
    t(balance, 500 - balance.length * 5, y),
  ];
}

function statementPage(extra: TextRun[] = [], pictures: Picture[] = []): PageSpec {
  return {
    texts: [
      t('Lanka Sample Bank PLC', 40, 40),
      ...HEADING,
      ...row(135, { date: '02/11/2026', text: 'SAMPLE GROCER', out: '1,250.00', balance: '23,750.00' }),
      ...row(150, { date: '05/11/2026', text: 'SAMPLE CAFE', out: '500.00', balance: '23,250.00' }),
      ...extra,
    ],
    pictures,
  };
}

const FULL_PAGE: Picture = { x: 0, y: 0, width: 595, height: 842 };

function rows(read: PdfTableRead): string[][] {
  if (!read.ok) throw new Error(`not read: ${read.failure}`);
  return read.sheet.rows;
}

function failure(read: PdfTableRead): string | null {
  return read.ok ? null : read.failure;
}

function droppedOf(read: PdfTableRead): { page: number; afterRow: number }[] {
  if (!read.ok) throw new Error(`not read: ${read.failure}`);
  return read.sheet.dropped;
}

describe('what a page is', () => {
  it.each<[string, Parameters<typeof pageKind>[0], PageKind]>([
    ['text', { shown: 300, hidden: 0, pictures: 1, coverage: 0.1 }, 'text'],
    [
      'text over half a page of pictures, 40 characters',
      { shown: 40, hidden: 0, pictures: 1, coverage: 0.9 },
      'text',
    ],
    ['39 characters over a full picture', { shown: 39, hidden: 0, pictures: 1, coverage: 0.9 }, 'scan_like'],
    ['few characters over exactly half', { shown: 10, hidden: 0, pictures: 1, coverage: 0.5 }, 'text'],
    ['a scan with an OCR layer', { shown: 0, hidden: 500, pictures: 1, coverage: 1 }, 'scan'],
    ['a scan with a stamp', { shown: 0, hidden: 0, pictures: 1, coverage: 0.95 }, 'scan'],
    ['hidden text without pictures', { shown: 300, hidden: 1, pictures: 0, coverage: 0 }, 'hidden'],
    ['nothing at all', { shown: 0, hidden: 0, pictures: 0, coverage: 0 }, 'blank'],
  ])('%s', (_, measure, kind) => {
    expect(pageKind(measure)).toBe(kind);
  });

  it.each<[string, PageKind[], boolean, string | null]>([
    ['text pages', ['text', 'text'], true, null],
    ['a scan', ['scan', 'scan'], true, 'scan'],
    ['text then a scan', ['text', 'scan'], false, 'mixed'],
    ['hidden text anywhere', ['text', 'hidden'], false, 'hidden_text'],
    ['a scan-like last page', ['text', 'scan_like'], true, null],
    ['a scan-like last page then blanks', ['text', 'scan_like', 'blank'], true, null],
    ['a scan-like page before text', ['text', 'scan_like', 'text'], false, 'mixed'],
    ['only a scan-like page', ['scan_like'], true, 'scan'],
    ['nothing but blanks', ['blank'], true, 'no_text'],
  ])('a file of %s', (_, kinds, complete, expected) => {
    expect(decideSoFar(kinds, complete)).toBe(expected);
  });
});

describe('reading a text PDF', () => {
  it('reads a statement into rows, a page turned by /Rotate included', async () => {
    const expected = [
      ['Lanka Sample Bank PLC'],
      ['Date', 'Description', 'Debit', 'Credit', 'Balance'],
      ['02/11/2026', 'SAMPLE GROCER', '1,250.00', '', '23,750.00'],
      ['05/11/2026', 'SAMPLE CAFE', '500.00', '', '23,250.00'],
    ];
    expect(rows(await readPdfTable(writePdf({ pages: [statementPage()] })))).toStrictEqual(expected);
    const turned = { ...statementPage(), rotate: 90 as const };
    expect(rows(await readPdfTable(writePdf({ pages: [turned] })))).toStrictEqual(expected);
  });

  it('reads kerned runs as one word and fake bold once, and leaves out a diagonal watermark', async () => {
    const page = statementPage([
      t('SAMPLE GROCER', 110.3, 135),
      t('COPY', 200, 400, { rotate: 45, size: 40 }),
      t('SAMPLE MARKET', 110, 165, { kernAt: 6 }),
      t('11/11/2026', 40, 165),
      t('200.00', 300, 165),
      t('23,050.00', 455, 165),
    ]);
    const read = rows(await readPdfTable(writePdf({ pages: [page] })));
    expect(read[2]).toStrictEqual(['02/11/2026', 'SAMPLE GROCER', '1,250.00', '', '23,750.00']);
    expect(read[4]).toStrictEqual(['11/11/2026', 'SAMPLE MARKET', '200.00', '', '23,050.00']);
    expect(read.flat()).not.toContain('COPY');
  });

  it('reads text drawn where no one sees it: in white and under a picture', async () => {
    const page = statementPage(
      [t('WHITE NOTE', 40, 300, { white: true }), t('UNDER A PICTURE', 40, 400)],
      [{ x: 30, y: 380, width: 200, height: 40 }],
    );
    const text = rows(await readPdfTable(writePdf({ pages: [page] }))).flat();
    expect(text).toContain('WHITE NOTE');
    expect(text).toContain('UNDER A PICTURE');
  });

  it('never reads metadata, annotations, form fields or attached files', async () => {
    const bytes = writePdf({
      pages: [{ ...statementPage(), annotation: 'PLANTED-ANNOTATION' }],
      info: { Title: 'PLANTED-TITLE', Author: 'PLANTED-AUTHOR' },
      formField: 'PLANTED-FIELD',
      attachment: { name: 'planted.txt', text: 'PLANTED-ATTACHMENT' },
    });
    expect(
      rows(await readPdfTable(bytes))
        .flat()
        .join(' '),
    ).not.toMatch(/PLANTED|planted/u);
  });
});

describe('scans, hidden text and blank pages', () => {
  it('refuses a scan with a hidden OCR layer, and hidden text beside shown text', async () => {
    const scan = {
      texts: [t('OCR LAYER TEXT OF A SCANNED PAGE', 40, 100, { hidden: true })],
      pictures: [FULL_PAGE],
    };
    expect(failure(await readPdfTable(writePdf({ pages: [scan, scan] })))).toBe('scan');
    const hiddenBeside = statementPage([t('INVISIBLE WORDS', 40, 300, { hidden: true })]);
    expect(failure(await readPdfTable(writePdf({ pages: [hiddenBeside] })))).toBe('hidden_text');
  });

  it('refuses text pages mixed with a scanned page', async () => {
    const scan = { pictures: [FULL_PAGE] };
    expect(failure(await readPdfTable(writePdf({ pages: [statementPage(), scan] })))).toBe('mixed');
  });

  it('reads a short last page printed over a full-page picture, but not the same page in the middle', async () => {
    const short = { texts: [t('Closing Balance 23,250.00', 40, 100)], pictures: [FULL_PAGE] };
    expect(failure(await readPdfTable(writePdf({ pages: [statementPage(), short] })))).toBeNull();
    expect(failure(await readPdfTable(writePdf({ pages: [statementPage(), short, statementPage()] })))).toBe(
      'mixed',
    );
    expect(failure(await readPdfTable(writePdf({ pages: [short] })))).toBe('scan');
  });

  it('allows a blank page before the heading’s page and after the last text page, and nowhere else', async () => {
    const cover = { texts: [t('Statement of Account', 40, 60), t('Account Number: 1000222333', 40, 80)] };
    const blank: PageSpec = {};
    expect(failure(await readPdfTable(writePdf({ pages: [cover, blank, statementPage()] })))).toBeNull();
    expect(failure(await readPdfTable(writePdf({ pages: [statementPage(), blank, statementPage()] })))).toBe(
      'blank_page',
    );
    const trailing = await readPdfTable(writePdf({ pages: [statementPage(), blank] }));
    expect(droppedOf(trailing)).toStrictEqual([{ page: 1, afterRow: 3, couldHidePayment: true }]);
  });
});

describe('pictures that could vanish, and limits', () => {
  it.each<[string, Partial<Picture>, string]>([
    ['declared over 16 megapixels', { declaredWidth: 5000, declaredHeight: 5000 }, 'picture'],
    ['without a width', { declaredWidth: null }, 'picture'],
    ['with a width of 0', { declaredWidth: 0 }, 'picture'],
    [
      'named with a # escape and over the limit',
      { declaredWidth: 5000, declaredHeight: 5000, escapedName: true },
      'picture',
    ],
  ])('refuses a picture %s before PDF.js opens the file', async (_, picture, expected) => {
    const page = statementPage([], [{ x: 40, y: 600, width: 50, height: 50, ...picture }]);
    expect(failure(await readPdfTable(writePdf({ pages: [page] })))).toBe(expected);
  });

  it('fails the read on an inline picture over the limit', async () => {
    const page = statementPage(
      [],
      [{ x: 40, y: 600, width: 50, height: 50, inline: true, declaredWidth: 5000, declaredHeight: 5000 }],
    );
    expect(failure(await readPdfTable(writePdf({ pages: [page] })))).toBe('unreadable');
  });

  it('treats a page whose only picture PDF.js dropped as blank: refused in the middle, dropped at the end', async () => {
    const lost: PageSpec = { pictures: [{ ...FULL_PAGE, inline: true, declaredWidth: null }] };
    expect(failure(await readPdfTable(writePdf({ pages: [statementPage(), lost, statementPage()] })))).toBe(
      'blank_page',
    );
    const atEnd = await readPdfTable(writePdf({ pages: [statementPage(), lost] }));
    expect(droppedOf(atEnd).at(-1)).toStrictEqual({ page: 1, afterRow: 3, couldHidePayment: true });
  });

  describe('a picture object a crafted file hides from the scan, with no size', () => {
    // A `>>stream` before a picture hides it from the scan (pdf-scan.test.ts pins that), and PDF.js
    // drops a picture with no width whatever the options: a scan answering 'ok' stands for both.
    const unseen = { scan: () => 'ok' as const };
    const lost: Picture = { ...FULL_PAGE, declaredWidth: null };

    it('leaves a picture-only page blank: refused in the middle, dropped at the end', async () => {
      const page: PageSpec = { pictures: [lost] };
      const middle = await readPdfTable(
        writePdf({ pages: [statementPage(), page, statementPage()] }),
        unseen,
      );
      const atEnd = await readPdfTable(writePdf({ pages: [statementPage(), page] }), unseen);
      expect([failure(middle), droppedOf(atEnd).at(-1)]).toStrictEqual([
        'blank_page',
        { page: 1, afterRow: 3, couldHidePayment: true },
      ]);
    });

    it('changes nothing read from a text page: a picture is never read as rows', async () => {
      const small: Picture = { x: 40, y: 600, width: 50, height: 50, declaredWidth: null };
      const read = await readPdfTable(writePdf({ pages: [statementPage([], [small])] }), unseen);
      expect(rows(read)).toStrictEqual(rows(await readPdfTable(writePdf({ pages: [statementPage()] }))));
    });

    it('reads a short page in the middle as text instead of refusing it as a scan (a known limit)', async () => {
      // Only the checks on values stand behind such a file (docs/learned-formats.md §7.1).
      const short: PageSpec = { texts: [t('Closing Balance 23,250.00', 40, 100)], pictures: [lost] };
      const read = await readPdfTable(writePdf({ pages: [statementPage(), short, statementPage()] }), unseen);
      expect(failure(read)).toBeNull();
    });
  });

  it('refuses more pages than the limit before reading any', async () => {
    const bytes = writePdf({ pages: [statementPage(), statementPage(), statementPage()] });
    expect(failure(await readPdfTable(bytes, { maxPages: 2 }))).toBe('too_many_pages');
  });

  it('calls a file that is not a PDF unreadable', async () => {
    expect(failure(await readPdfTable(new TextEncoder().encode('%PDF-1.7\nnot really a pdf')))).toBe(
      'unreadable',
    );
  });
});

describe('locked files', () => {
  it.each(['rc4-128', 'aes-256'] as const)('opens a %s file only with its password', async (method) => {
    const bytes = writePdf({ pages: [statementPage()], encrypt: { method, userPassword: '000000' } });
    expect(failure(await readPdfTable(bytes))).toBe('locked');
    expect(failure(await readPdfTable(bytes, { password: '000001' }))).toBe('wrong_password');
    expect(rows(await readPdfTable(bytes, { password: '000000' }))[2]).toStrictEqual([
      '02/11/2026',
      'SAMPLE GROCER',
      '1,250.00',
      '',
      '23,750.00',
    ]);
  });
});
