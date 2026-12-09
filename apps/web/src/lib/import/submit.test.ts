/**
 * The web's statement upload (docs/learned-formats.md §2.5, §7.1, §8.3): a PDF is read by the PDF
 * function, never here; with PDFs off for this person a crafted `.pdf` gets today's words and
 * nothing is sent to be stored; the PDF function out of reach is "try again", nothing stored. The
 * use-case, the session and the PDF reader are injected (UploadDeps). Synthetic files only.
 */
import { describe, expect, it } from 'vitest';
import type { StatementUpload } from '@nett/server/formats.ts';
import type { PdfReader } from '@nett/server/formats/upload.ts';
import {
  PDF_READER_UNAVAILABLE_WORDS,
  PdfReaderUnavailableError,
} from '@nett/server/platform/statement-files-client.ts';
import { submitUpload } from './submit.ts';
import type { UploadDeps } from './submit.ts';

const ACTOR = { type: 'web', userId: '00000000-0000-4000-8000-000000000001' } as const;
const NOW = new Date('2026-12-09T10:00:00+05:30');

function pdfFile(): File {
  return new File(['%PDF-1.7\n'], 'statement.pdf', { type: 'application/pdf' });
}

/** The function's reader as the web holds it; a stand-in that must never be called by these tests. */
const functionReader: PdfReader = async () => {
  throw new Error('no PDF is read in a unit test');
};

/** Deps where PDFs are read (or not) for this person, and the use-case is recorded or fails. */
function seams(opts: { pdf: boolean; submit?: UploadDeps['submit'] }): {
  deps: UploadDeps;
  sent: Parameters<UploadDeps['submit']>[];
} {
  const sent: Parameters<UploadDeps['submit']>[] = [];
  const imported: StatementUpload = { kind: 'needs_password', wrong: false, message: 'Synthetic.' };
  return {
    sent,
    deps: {
      files: async () => ({ pdf: opts.pdf }),
      viewer: async () => ({ kind: 'user', actor: ACTOR, now: NOW }),
      readPdf: () => functionReader,
      submit:
        opts.submit ??
        (async (...args) => {
          sent.push(args);
          return imported;
        }),
    },
  };
}

describe('submitUpload', () => {
  it('with PDFs off for this person, refuses a crafted .pdf in today’s words and sends nothing', async () => {
    const { deps, sent } = seams({ pdf: false });
    await expect(submitUpload(pdfFile(), {}, deps)).resolves.toMatchObject({
      ok: false,
      error: {
        message: 'A .pdf file is not a statement export. Use the CSV or XLSX your bank lets you download.',
      },
    });
    expect(sent).toStrictEqual([]);
  });

  it('hands a PDF to the PDF function’s reader, never one of its own', async () => {
    const { deps, sent } = seams({ pdf: true });
    await submitUpload(pdfFile(), {}, deps);
    expect(sent.map(([, job]) => job.deps.readPdf)).toStrictEqual([functionReader]);
  });

  it('says try again when the PDF function is out of reach, and nothing was stored', async () => {
    const { deps } = seams({
      pdf: true,
      submit: async () => {
        throw new PdfReaderUnavailableError('unreachable');
      },
    });
    await expect(submitUpload(pdfFile(), {}, deps)).resolves.toStrictEqual({
      ok: false,
      error: {
        code: 'unexpected',
        title: 'Nothing was imported',
        message: PDF_READER_UNAVAILABLE_WORDS,
        retryable: true,
      },
    });
  });
});
