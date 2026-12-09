/**
 * Fingerprints (ARCHITECTURE.md §5.1 step 2, §5.2 steps 0 and 4). The source strings are pure;
 * hashing uses Web Crypto (crypto.subtle), available in Node and Deno.
 */
import type { StatementRow } from '../types.ts';
import { normalizePattern } from '../rules/text.ts';

const SEP = '\u001F';

export async function sha256Hex(data: string | Uint8Array): Promise<string> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** ISO instant truncated to the second, in UTC (so offsets of the same instant agree). */
export function instantToSecond(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) throw new RangeError(`not an instant: ${iso}`);
  return `${at.toISOString().slice(0, 19)}Z`;
}

/**
 * sender ‖ text ‖ receivedAt truncated to the second, then ‖ the delivery id when the phone sent
 * one (D-133): two identical alerts in one second with different ids are two messages. Without an
 * id the source is exactly what it was before ids existed, so stored fingerprints still match.
 */
export function smsFingerprintSource(
  sender: string,
  text: string,
  receivedAt: string,
  deliveryId?: string,
): string {
  const source = [sender.trim().toUpperCase(), text, instantToSecond(receivedAt)];
  if (deliveryId !== undefined) source.push(deliveryId.toLowerCase());
  return source.join(SEP);
}

/**
 * accountId ‖ txnDate ‖ amount ‖ balance ?? '' ‖ normalised description ‖ occurrence index of this
 * exact tuple within the file. One source string per row, in file order.
 */
export function rowFingerprintSources(accountId: string, rows: readonly StatementRow[]): string[] {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const tuple = [
      accountId,
      row.txnDate,
      String(row.amount),
      row.balance === null ? '' : String(row.balance),
      normalizePattern(row.description),
    ].join(SEP);
    const occurrence = seen.get(tuple) ?? 0;
    seen.set(tuple, occurrence + 1);
    return `${tuple}${SEP}${occurrence}`;
  });
}

export async function rowFingerprints(accountId: string, rows: readonly StatementRow[]): Promise<string[]> {
  return Promise.all(rowFingerprintSources(accountId, rows).map(async (s) => sha256Hex(s)));
}
