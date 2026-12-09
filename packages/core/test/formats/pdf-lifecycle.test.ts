/**
 * The PDF page loop's housekeeping (docs/learned-formats.md §7.1): every page it opens is cleaned
 * up, and the document is destroyed whatever happens, against a stand-in PDF.js.
 */
import { describe, expect, it } from 'vitest';
import { readPdfTable } from '../../src/formats/pdf.ts';
import type { PdfJs, PdfJsPage } from '../../src/formats/pdf.ts';

const OPS = {
  save: 10,
  restore: 11,
  transform: 12,
  paintFormXObjectBegin: 74,
  paintFormXObjectEnd: 75,
  setTextRenderingMode: 22,
  showText: 44,
  paintImageXObject: 85,
  paintInlineImageXObject: 86,
  paintImageMaskXObject: 83,
};

function standIn(failOnPage: number | null): { pdfjs: PdfJs; calls: string[] } {
  const calls: string[] = [];
  const page = (n: number): PdfJsPage => ({
    view: [0, 0, 595, 842],
    getViewport: () => ({ width: 595, height: 842, transform: [1, 0, 0, -1, 0, 842] }),
    getTextContent: async () => ({
      items: [{ str: 'Hello', transform: [10, 0, 0, 10, 40, 800], width: 25 }],
    }),
    getOperatorList: async () => {
      if (n === failOnPage) throw new Error('broken page');
      return {
        fnArray: [OPS.showText],
        argsArray: [[['H', 'e', 'l', 'l', 'o'].map((unicode) => ({ unicode }))]],
      };
    },
    cleanup: () => calls.push(`cleanup ${n}`),
  });
  const pdfjs: PdfJs = {
    OPS,
    getDocument: () => ({
      promise: Promise.resolve({ numPages: 3, getPage: async (n: number) => page(n) }),
      destroy: async () => {
        calls.push('destroy');
      },
    }),
  };
  return { pdfjs, calls };
}

describe('the page loop', () => {
  it('cleans up every page and destroys the document', async () => {
    const { pdfjs, calls } = standIn(null);
    await readPdfTable(new TextEncoder().encode('%PDF-1.7'), { pdfjs: async () => pdfjs });
    expect(calls).toStrictEqual(['cleanup 1', 'cleanup 2', 'cleanup 3', 'destroy']);
  });

  it('cleans up the page that failed and still destroys the document', async () => {
    const { pdfjs, calls } = standIn(2);
    const read = await readPdfTable(new TextEncoder().encode('%PDF-1.7'), { pdfjs: async () => pdfjs });
    expect(read.ok).toBe(false);
    expect(calls).toStrictEqual(['cleanup 1', 'cleanup 2', 'destroy']);
  });
});
