/** Tiny Web-standard HTTP helpers shared by the ingest and MCP adapters (Node + Deno). */

export const NO_STORE = { 'cache-control': 'no-store' } as const;

export function json(body: unknown, status: number, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { ...NO_STORE, ...headers } });
}

export class BodyTooLargeError extends Error {
  constructor() {
    super('request body too large');
    this.name = 'BodyTooLargeError';
  }
}

/**
 * Reads at most `maxBytes` of the body without trusting Content-Length: a longer body throws
 * BodyTooLargeError as soon as the limit is crossed (the rest is never buffered).
 */
export async function readBodyLimited(req: Request, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(req.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > maxBytes) throw new BodyTooLargeError();
  if (req.body === null) return new Uint8Array(0);
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    // oxlint-disable-next-line no-await-in-loop -- a stream is read one chunk at a time
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) break;
    chunks.push(value);
  }
  if (total > maxBytes) {
    await reader.cancel().catch(() => null);
    throw new BodyTooLargeError();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/** UTF-8 JSON, or null when the bytes are not valid UTF-8 or not valid JSON. */
export function parseJsonBytes(bytes: Uint8Array): unknown {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    const value: unknown = JSON.parse(text);
    return value;
  } catch {
    return null;
  }
}

export function isJsonContentType(header: string | null): boolean {
  if (header === null) return false;
  const [type] = header.split(';');
  return type?.trim().toLowerCase() === 'application/json';
}
