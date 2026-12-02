/** Server-side error logging for errors the UI turns into designed states. Never logs secrets. */
import 'server-only';

export function logServerError(scope: string, error: unknown): void {
  const name = error instanceof Error ? error.name : typeof error;
  const message = error instanceof Error ? error.message : '';
  // oxlint-disable-next-line no-console -- the one server log sink; Vercel collects stderr
  console.error(`[nett:${scope}] ${name}: ${message}`);
}
