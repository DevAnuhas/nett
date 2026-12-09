/**
 * What the PDF function's answer to a key probe means (scripts/statement-files-probe.ts): the
 * probe sends the web's derived key and no file, so the function's first check after the key
 * (the content type) answers when the key is accepted. Pure.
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
