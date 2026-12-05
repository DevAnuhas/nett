/**
 * Server-side logging: errors the UI turns into designed states, and what a scheduled job did.
 * Never logs secrets.
 */
import 'server-only';

export function logServerError(scope: string, error: unknown): void {
  const name = error instanceof Error ? error.name : typeof error;
  const message = error instanceof Error ? error.message : '';
  // oxlint-disable-next-line no-console -- the one server log sink; Vercel collects stderr
  console.error(`[nett:${scope}] ${name}: ${message}`);
}

/** What a scheduled job did (counts, and ids where its decision allows them). */
export function logServerInfo(scope: string, message: string): void {
  // oxlint-disable-next-line no-console -- the one server log sink; Vercel collects stdout
  console.info(`[nett:${scope}] ${message}`);
}
