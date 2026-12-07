/**
 * Text that reaches the model or the person from the AI path: plain, one line, and cut to a cap.
 * Caps count UTF-16 units, as the rest of Nett's validation does (`requireLabel`), which is never
 * fewer than Postgres' `char_length`, so a cut text always fits its column. A cut never leaves half
 * of a surrogate pair. Pure.
 */

// oxlint-disable-next-line no-control-regex -- matching control characters is the point
const CONTROL = /[\u0000-\u001F\u007F]/gu;

/** U+D800 to U+DBFF: the first half of a surrogate pair. */
const HIGH_SURROGATE_FIRST = 55_296;
const HIGH_SURROGATE_LAST = 56_319;

/** The first `max` UTF-16 units of `text`, without a dangling high surrogate. */
export function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max);
  const last = head.codePointAt(head.length - 1) ?? 0;
  return last >= HIGH_SURROGATE_FIRST && last <= HIGH_SURROGATE_LAST ? head.slice(0, -1) : head;
}

/** Control characters out, spaces collapsed, trimmed. */
export function oneLine(text: string): string {
  return text.replaceAll(CONTROL, ' ').replaceAll(/\s+/gu, ' ').trim();
}

/** Plain words cut to `max`. */
export function plainText(text: string, max: number): string {
  return cut(oneLine(text), max).trim();
}
