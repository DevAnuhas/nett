/**
 * How the web, the app API and MCP read a PDF (docs/learned-formats.md §7.1, D-135): they hand it
 * to the PDF function (`supabase/functions/statement-files`) and take back the table, so a hostile file can
 * only exhaust a worker that serves PDFs, and only that function carries PDF.js. Nothing here
 * imports the reader. Runtime-agnostic (Web APIs only).
 *
 * The function is called with the key statement-files-key.ts derives. The password, when there is one,
 * goes in the request body, never in a header or the URL, and is in nothing this module returns.
 */
import { z } from 'zod';
import { PDF_FAILURES } from '@nett/core/formats/table.ts';
import type { TableResult } from '@nett/core/formats/table.ts';
import type { PdfReader } from '../formats/upload.ts';

import { statementFilesKey, statementFilesUrl } from './statement-files-key.ts';

export { statementFilesKey, statementFilesUrl, STATEMENT_FILES_FUNCTION } from './statement-files-key.ts';

/** A worker that served the PDF ran out of CPU or memory (Supabase answers 546): the file's doing. */
export const WORKER_LIMIT_STATUS = 546;

/** How long a read may take before the upload gives up on it. */
export const PDF_READ_TIMEOUT_MS = 60_000;

const ROW_INDEX = z.int().min(0);

/** A PDF's table exactly as `readPdfStatementTable` makes it; anything else is not trusted. */
const PDF_TABLE_RESULT = z.union([
  z.strictObject({
    ok: z.literal(true),
    table: z.strictObject({
      container: z.literal('pdf_text'),
      delimiter: z.null(),
      date1904: z.literal(false),
      sheets: z.tuple([z.array(z.array(z.string()))]),
      reader: z.string().min(1),
      pdf: z.strictObject({
        pageStarts: z.array(ROW_INDEX),
        headingRow: ROW_INDEX.nullable(),
        unclearRows: z.array(ROW_INDEX),
        pageTotalRows: z.array(ROW_INDEX),
        dropped: z.array(
          z.strictObject({ page: ROW_INDEX, afterRow: z.int().min(-1), couldHidePayment: z.boolean() }),
        ),
      }),
    }),
  }),
  z.strictObject({
    ok: z.literal(false),
    error: z.literal('pdf'),
    failure: z.enum(PDF_FAILURES),
    detail: z.string(),
  }),
]);

/** The PDF function's answer, or null when it isn't one it gives. */
export function parsePdfTableResult(value: unknown): TableResult | null {
  const parsed = PDF_TABLE_RESULT.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** What every adapter tells the person when the PDF function can't be reached: nothing was stored. */
export const PDF_READER_UNAVAILABLE_WORDS = 'Nett couldn’t open PDFs just now. Try again in a minute.';

/** Thrown when the PDF function can't be reached or answers wrongly: the upload fails, nothing is stored. */
export class PdfReaderUnavailableError extends Error {
  constructor(detail: string) {
    super(`the PDF reader is unavailable (${detail})`);
    this.name = 'PdfReaderUnavailableError';
  }
}

export interface StatementFilesTarget {
  url: string;
  key: string;
}

/**
 * How many times a PDF is sent when its worker is stopped (546). A worker serves several requests,
 * so another person's hostile file can stop the one this PDF landed on: one more try, on a fresh
 * worker, reads it. A file that stops its worker twice is the file's doing.
 */
export const WORKER_LIMIT_TRIES = 2;

/** One send of the PDF to the function: its response, or null when the function couldn't be reached. */
async function sendOnce(
  target: StatementFilesTarget,
  pdf: { bytes: Uint8Array; password?: string },
  send: typeof fetch,
): Promise<Response | null> {
  const form = new FormData();
  form.set('pdf', new Blob([new Uint8Array(pdf.bytes)], { type: 'application/pdf' }), 'statement.pdf');
  if (pdf.password !== undefined) form.set('password', pdf.password);
  return send(target.url, {
    method: 'POST',
    headers: { authorization: `Bearer ${target.key}` },
    body: form,
    redirect: 'error',
    signal: AbortSignal.timeout(PDF_READ_TIMEOUT_MS),
  }).catch(() => null);
}

/**
 * Reads a PDF through the PDF function. A worker stopped twice (546, see WORKER_LIMIT_TRIES) means
 * the file can't be read (its words, as any unreadable PDF); a function that can't be reached or
 * answers wrongly throws, so the person is told to try again rather than to fetch the file again.
 * Without a target (no secret key here) every PDF throws the same way.
 */
export function httpPdfReader(target: StatementFilesTarget | null, send: typeof fetch = fetch): PdfReader {
  return async (bytes, opts) => {
    if (target === null) throw new PdfReaderUnavailableError('no key');
    const pdf = { bytes, ...(opts.password === undefined ? {} : { password: opts.password }) };
    for (let tries = 1; ; tries += 1) {
      // oxlint-disable-next-line no-await-in-loop -- a second send only after the first one's answer
      const response = await sendOnce(target, pdf, send);
      if (response === null) throw new PdfReaderUnavailableError('unreachable');
      if (response.status === WORKER_LIMIT_STATUS) {
        // oxlint-disable-next-line no-await-in-loop -- see above
        await response.body?.cancel();
        if (tries < WORKER_LIMIT_TRIES) continue;
        return { ok: false, error: 'pdf', failure: 'unreadable', detail: 'the reader ran out of resources' };
      }
      if (response.status !== 200) {
        // oxlint-disable-next-line no-await-in-loop -- see above
        await response.body?.cancel();
        throw new PdfReaderUnavailableError(`status ${response.status}`);
      }
      // oxlint-disable-next-line no-await-in-loop -- see above
      const answer = parsePdfTableResult(await response.json().catch(() => null));
      if (answer === null) throw new PdfReaderUnavailableError('answer');
      return answer;
    }
  };
}

/**
 * The reader built from a project URL and secret key (the web's, or a function's at cold start):
 * the key is derived once, on the first PDF, from the secret key trimmed. Without a secret key, or
 * with an empty one, every PDF throws PdfReaderUnavailableError and nothing is sent.
 */
export function statementFilesReader(
  supabaseUrl: string,
  secretKey: string | null,
  send: typeof fetch = fetch,
): PdfReader {
  // No key, or an empty one (from which no key can be derived): every PDF is "try again".
  const secret = secretKey?.trim() ?? '';
  if (secret === '') return httpPdfReader(null, send);
  const url = statementFilesUrl(supabaseUrl);
  let key: Promise<string> | null = null;
  return async (bytes, opts) => {
    key ??= statementFilesKey(secret);
    return httpPdfReader({ url, key: await key }, send)(bytes, opts);
  };
}
