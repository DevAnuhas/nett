/**
 * What the PDF function's answer to a key probe means (scripts/statement-files-probe.ts): the
 * probe sends the web's derived key and no file, so the function's first check after the key
 * (the content type) answers when the key is accepted. And what to print when no answer came.
 * Pure.
 */

export const PROBE_MEANINGS: Readonly<Record<number, string>> = {
  415: 'accepted: the web’s key matches a key the PDF function holds',
  401: 'refused: the web’s SUPABASE_SECRET_KEY matches none of the project’s secret keys the function holds',
  503: 'the PDF function holds no secret key at all',
  404: 'no PDF function at this project URL: deploy statement-files first',
};

/** One line for the status: never the key, never the derived key. */
export function probeLine(status: number): string {
  return `${status}: ${PROBE_MEANINGS[status] ?? 'an answer the probe doesn’t know; read the function’s logs'}`;
}

/** What an error code looks like: no URL, key or message fits it. */
const CODE = /^[A-Za-z][A-Za-z0-9_]{0,39}$/u;

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined;
}

function codeIn(value: unknown): string | null {
  return typeof value === 'string' && CODE.test(value) ? value : null;
}

/**
 * One line for a probe that got no answer (a network error, a redirect, the timeout): only an error
 * code (bun's on the error, Node's on its cause, else the error's name), never the message, which
 * can name the URL.
 */
export function failureLine(error: unknown): string {
  const code =
    codeIn(field(error, 'code')) ??
    codeIn(field(field(error, 'cause'), 'code')) ??
    codeIn(field(error, 'name')) ??
    'unknown';
  return `no answer: ${code} (a network error, a redirect or the 15 s timeout)`;
}
