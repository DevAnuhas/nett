/**
 * The key the PDF function accepts (docs/learned-formats.md §7.1, D-135), derived from the
 * project's secret key (the one Storage uses), so no new secret is set and the secret key itself
 * never travels. A module of its own, with nothing but Web Crypto, so the PDF function's bundle
 * carries only the reader (the hosted bundler's limit is 5 MB). Runtime-agnostic.
 */

export const STATEMENT_FILES_FUNCTION = 'statement-files';

/** What the derived key signs: a new label gives a new key, so old ones stop working. */
const KEY_LABEL = 'nett statement-files v1';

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
