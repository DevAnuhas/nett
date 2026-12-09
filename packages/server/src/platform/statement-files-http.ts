/**
 * The PDF function's endpoint (docs/learned-formats.md §7.1, D-135), runtime-agnostic: the Edge
 * Function `statement-files` is a thin adapter around it, and tests drive it with real Requests in
 * Node. It reads one PDF into a table and nothing else: no database, no storage, no model. The web,
 * the app API and MCP call it, with a key statement-files-key.ts derives from one of the project's
 * secret keys; it accepts a key from any it holds.
 *
 * Order of checks, cheapest first: method (405), key (401; 503 without one), content type (415),
 * body size (413), the form (400: a `pdf` file that starts `%PDF-`, an optional `password` of
 * 1–128 characters). Then the read; its answer, a table or why not, is the 200 body. The password
 * is used for that read only: it is in no answer, log line or error.
 */
import { MAX_STATEMENT_BYTES } from '@nett/core/parsers/shared/statement.ts';
import { readPdfStatementTable } from '@nett/core/formats/read-pdf.ts';
import type { PdfReadOptions } from '@nett/core/formats/read-pdf.ts';
import { isPdf } from '@nett/core/formats/table.ts';
import type { TableResult } from '@nett/core/formats/table.ts';
import { BodyTooLargeError, json, readBodyLimited } from './http.ts';
import { bearerToken, timingSafeEqualText } from './tokens.ts';

export const STATEMENT_FILES_LIMITS = {
  /** The largest statement, plus room for the form around it. */
  maxBodyBytes: MAX_STATEMENT_BYTES + 16_384,
  maxPasswordChars: 128,
} as const;

export interface StatementFilesDeps {
  /**
   * The keys a caller may present: one derived from each project secret the function holds (its
   * storage key, the project's default secret key). None: it answers 503.
   */
  keys: readonly string[];
  /** The reader; tests pass a double. Defaults to `readPdfStatementTable`. */
  read?: (bytes: Uint8Array, opts: PdfReadOptions) => Promise<TableResult>;
  /** Told the name of an unexpected error, never the request. */
  onError?: (name: string) => void;
}

const fail = (error: string, status: number, headers: Record<string, string> = {}): Response =>
  json({ error }, status, headers);

function isMultipart(header: string | null): boolean {
  const [type] = (header ?? '').split(';');
  return type?.trim().toLowerCase() === 'multipart/form-data';
}

interface Upload {
  bytes: Uint8Array;
  password: string | undefined;
}

/** The form's PDF and password, or null when the form isn't the one this endpoint takes. */
async function uploadOf(body: Uint8Array, contentType: string): Promise<Upload | null> {
  const form = await new Response(new Uint8Array(body), { headers: { 'content-type': contentType } })
    .formData()
    .catch(() => null);
  if (form === null) return null;
  const pdf = form.get('pdf');
  const password = form.get('password');
  if (!(pdf instanceof Blob)) return null;
  if (password !== null) {
    if (typeof password !== 'string') return null;
    if (password.length === 0 || password.length > STATEMENT_FILES_LIMITS.maxPasswordChars) return null;
  }
  const bytes = new Uint8Array(await pdf.arrayBuffer());
  if (!isPdf(bytes)) return null;
  return { bytes, password: password ?? undefined };
}

/** Whether the token is one of the keys, each compared in constant time (every one, always). */
async function accepted(token: string, keys: readonly string[]): Promise<boolean> {
  const matches = await Promise.all(keys.map(async (key) => timingSafeEqualText(token, key)));
  return matches.includes(true);
}

async function handle(request: Request, deps: StatementFilesDeps): Promise<Response> {
  if (request.method !== 'POST') return fail('method_not_allowed', 405, { allow: 'POST' });
  if (deps.keys.length === 0) return fail('unavailable', 503);
  const token = bearerToken(request.headers.get('authorization'));
  if (token === null || !(await accepted(token, deps.keys))) {
    return fail('unauthorized', 401, { 'www-authenticate': 'Bearer' });
  }
  const contentType = request.headers.get('content-type');
  if (contentType === null || !isMultipart(contentType)) return fail('unsupported_media_type', 415);
  const body = await readBodyLimited(request, STATEMENT_FILES_LIMITS.maxBodyBytes).catch((error: unknown) => {
    if (error instanceof BodyTooLargeError) return null;
    throw error;
  });
  if (body === null) return fail('payload_too_large', 413);
  const upload = await uploadOf(body, contentType);
  if (upload === null) return fail('invalid_request', 400);
  const read = deps.read ?? readPdfStatementTable;
  const result = await read(upload.bytes, upload.password === undefined ? {} : { password: upload.password });
  return json(result, 200);
}

/** See the module comment. */
export function createStatementFilesHandler(
  deps: StatementFilesDeps,
): (request: Request) => Promise<Response> {
  return async (request) => {
    try {
      return await handle(request, deps);
    } catch (error) {
      deps.onError?.(error instanceof Error ? error.name : 'unknown');
      return fail('internal', 500);
    }
  };
}
