/**
 * One form for an SMS sender, however the phone, the Shortcut or a person wrote it (D-132). Every
 * place Nett compares or stores a sender uses it: plug-in matching, the senders a person binds,
 * ingest's admission and routing, and what the app API returns. Pinned by `sender-vectors.ts`.
 *
 * Trim and upper-case; drop spaces of any kind, dashes, dots and brackets; a Sri Lankan number in
 * any local or international form becomes `+94` and its nine digits. Short codes, other countries'
 * numbers and alphanumeric ids stay as they are. Nothing left is the unknown sender.
 */

/** No sender, or none Nett can name. */
export const UNKNOWN_SENDER = '';

/** Spaces (any), dots, brackets, and every dash a keyboard or a phone's formatting may type. */
const PUNCTUATION = /[\s.()\-‐-―−]/gu;

/** +94, 0094 or 94, then an optional trunk 0, or a local 0; then the nine digits. */
const SRI_LANKAN_NUMBER = /^(?:(?:\+|00)?940?|0)(?<digits>[0-9]{9})$/u;

export function normalizeSender(sender: string): string {
  const compact = sender.trim().toUpperCase().replaceAll(PUNCTUATION, '');
  const digits = SRI_LANKAN_NUMBER.exec(compact)?.groups?.digits;
  return digits === undefined ? compact : `+94${digits}`;
}
