/**
 * Calling the MCP handler and the ingest endpoint as a real client would, for the DB-level
 * acceptance tests (no fakes). Synthetic data only.
 */
import { z } from 'zod';

export const RESOURCE = 'https://project.supabase.test/functions/v1/mcp';
const HOUR = 3_600_000;

/** A ComBank purchase SMS an hour ago, with the time printed in Colombo as the bank does. */
export interface PurchaseSms {
  text: string;
  sender: string;
  received_at: string;
}

export function purchaseSms(merchant: string, amount: string): PurchaseSms {
  const at = new Date(Date.now() - HOUR);
  const local = new Date(at.getTime() + 5.5 * HOUR);
  const dd = String(local.getUTCDate()).padStart(2, '0');
  const mm = String(local.getUTCMonth() + 1).padStart(2, '0');
  const yy = String(local.getUTCFullYear()).slice(2);
  const hour = local.getUTCHours() % 12 === 0 ? 12 : local.getUTCHours() % 12;
  const time = `${String(hour).padStart(2, '0')}:${String(local.getUTCMinutes()).padStart(2, '0')} ${local.getUTCHours() < 12 ? 'AM' : 'PM'}`;
  return {
    text: `Dear Cardholder, Purchase at ${merchant} COLOMBO 05 LK for LKR ${amount} on ${dd}/${mm}/${yy} ${time} has been authorised on your debit card ending #1234.`,
    sender: 'COMBANK',
    received_at: new Date(at.getTime() + 60_000).toISOString(),
  };
}

const toolResult = z.looseObject({
  isError: z.boolean().optional(),
  structuredContent: z.record(z.string(), z.unknown()).optional(),
  content: z.array(z.looseObject({ text: z.string() })).default([]),
});

export interface Call {
  status: number;
  isError: boolean;
  text: string;
  structured: Record<string, unknown>;
}

/** Calls tools as a 2025 client would, on the MCP endpoint at `resource`. */
export function toolCaller(resource: string) {
  return async (
    handler: (r: Request) => Promise<Response>,
    token: string,
    name: string,
    args: unknown,
  ): Promise<Call> => {
    const res = await handler(
      new Request(resource, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'mcp-protocol-version': '2025-06-18',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name, arguments: args },
        }),
      }),
    );
    const raw = await res.text();
    if (res.status !== 200) return { status: res.status, isError: true, text: raw, structured: {} };
    const line = raw.split('\n').find((l) => l.startsWith('data: '));
    const body: unknown = JSON.parse(line === undefined ? raw : line.slice(6));
    const result = toolResult.parse(
      typeof body === 'object' && body !== null ? Reflect.get(body, 'result') : {},
    );
    return {
      status: res.status,
      isError: result.isError === true,
      text: result.content.map((c) => c.text).join(''),
      structured: result.structuredContent ?? {},
    };
  };
}

export const call = toolCaller(RESOURCE);

export function ingestRequest(token: string, sms: PurchaseSms): Request {
  return new Request('http://localhost/functions/v1/ingest', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(sms),
  });
}

/** `{id, name}` items of a structured result field (categories, people, ...). */
export function namedItems(value: unknown): { id: string; name: string }[] {
  return z.array(z.looseObject({ id: z.string(), name: z.string() })).parse(value);
}
