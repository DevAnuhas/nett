/**
 * How the app API and MCP read a PDF (docs/learned-formats.md §7.1, D-135): they hand it to the PDF
 * function (`supabase/functions/statement-files`) and take back the table, so a hostile file can
 * only exhaust a worker that serves PDFs, and only that function carries PDF.js. Nothing here
 * imports the reader. Runtime-agnostic (Web APIs only).
 *
 * The function is called with a key derived from the project's secret key (the one Storage uses),
 * so no new secret is set and the secret key itself never travels. The password, when there is one,
 * goes in the request body, never in a header or the URL, and is in nothing this module returns.
 */
import { z } from 'zod';
import { PDF_FAILURES } from '@nett/core/formats/table.ts';
import type { TableResult } from '@nett/core/formats/table.ts';
import type { PdfReader } from '../formats/upload.ts';

export const STATEMENT_FILES_FUNCTION = 'statement-files';

/** What the derived key signs: a new label gives a new key, so old ones stop working. */
const KEY_LABEL = 'nett statement-files v1';

/** A worker that served the PDF ran out of CPU or memory (Supabase answers 546): the file's doing. */
export const WORKER_LIMIT_STATUS = 546;

/** How long a read may take before the upload gives up on it. */
export const PDF_READ_TIMEOUT_MS = 60_000;

/** The key the PDF function accepts, derived from the project's secret key (HMAC-SHA-256, hex). */
export async function statementFilesKey(secretKey: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secretKey),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(KEY_LABEL)));
  return [...mac].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The PDF function's URL from the runtime's project URL. */
export function statementFilesUrl(supabaseUrl: string): string {
  return `${supabaseUrl.replace(/\/+$/u, '')}/functions/v1/${STATEMENT_FILES_FUNCTION}`;
}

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
 * Reads a PDF through the PDF function. A worker it exhausted means the file can't be read (its
 * words, as any unreadable PDF); a function that can't be reached or answers wrongly throws, so the
 * person is told to try again rather than to fetch the file again. Without a target (no secret key
 * in this function) every PDF throws the same way.
 */
export function httpPdfReader(target: StatementFilesTarget | null, send: typeof fetch = fetch): PdfReader {
  return async (bytes, opts) => {
    if (target === null) throw new PdfReaderUnavailableError('no key');
    const form = new FormData();
    form.set('pdf', new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }), 'statement.pdf');
    if (opts.password !== undefined) form.set('password', opts.password);
    const response = await send(target.url, {
      method: 'POST',
      headers: { authorization: `Bearer ${target.key}` },
      body: form,
      redirect: 'error',
      signal: AbortSignal.timeout(PDF_READ_TIMEOUT_MS),
    }).catch(() => null);
    if (response === null) throw new PdfReaderUnavailableError('unreachable');
    if (response.status === WORKER_LIMIT_STATUS) {
      await response.body?.cancel();
      return { ok: false, error: 'pdf', failure: 'unreadable', detail: 'the reader ran out of resources' };
    }
    if (response.status !== 200) {
      await response.body?.cancel();
      throw new PdfReaderUnavailableError(`status ${response.status}`);
    }
    const answer = parsePdfTableResult(await response.json().catch(() => null));
    if (answer === null) throw new PdfReaderUnavailableError('answer');
    return answer;
  };
}
