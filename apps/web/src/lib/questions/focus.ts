/**
 * `/questions?q=<questionId>`: every question notification and agent link (core questionUrl) lands
 * here. The question comes to the front when it is still open; otherwise the page says so calmly.
 */

const QUESTION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/** The linked question id, lower-cased like the server's ids; anything else is ignored. */
export function focusParam(value?: string | string[]): string | null {
  return typeof value === 'string' && QUESTION_ID.test(value) ? value.toLowerCase() : null;
}

/**
 * The queue is read a page at a time. A link to a question that is not on a full first page may
 * still be open further down, so the page re-reads the widest queue before calling it answered.
 */
export function needsWiderQueue(ids: readonly string[], focusId: string | null, limit: number): boolean {
  return focusId !== null && !ids.includes(focusId) && ids.length >= limit;
}
