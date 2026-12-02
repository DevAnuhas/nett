/** In-app links that server code puts into notifications and tool results. One source of truth. */

/** The questions screen with this question brought to the front (`/questions?q=<id>`). */
export function questionUrl(questionId: string): string {
  return `/questions?q=${encodeURIComponent(questionId)}`;
}
