/** Owner: engine builder. SMS -> inbox original -> estimated transaction / event / question. ARCHITECTURE.md §5.1 */
import type { Ctx } from './db.ts';
import type { IngestSmsInput, IngestSmsResult } from './contracts.ts';
import { notImplementedAsync } from './errors.ts';

/** Idempotent by fingerprint. OTPs are dropped before anything is stored. Must finish well under 1 s. */
export async function ingestSms(_ctx: Ctx, _input: IngestSmsInput): Promise<IngestSmsResult> {
  return notImplementedAsync('ingestSms');
}
