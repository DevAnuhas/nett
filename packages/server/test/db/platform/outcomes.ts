import { NettError } from '../../../src/errors.ts';

/** How each attempt ended: 'ok', a NettError code, a Postgres error code, or the error name. */
export async function outcomes(attempts: readonly Promise<unknown>[]): Promise<string[]> {
  const settled = await Promise.allSettled(attempts);
  return settled.map((s) => (s.status === 'fulfilled' ? 'ok' : codeOf(s.reason)));
}

export function codeOf(error: unknown): string {
  if (error instanceof NettError) return error.code;
  if (typeof error === 'object' && error !== null && 'code' in error) return String(error.code);
  return error instanceof Error ? error.name : 'unknown';
}
