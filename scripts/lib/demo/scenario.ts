/**
 * Loads a generated scenario (packages/core/test/fixtures/scenarios/<name>/, written by the
 * parsers builder's scripts/gen-scenarios.ts) as a DemoScenario: the SMS in receive order and the
 * statement exports in name order.
 */
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import type { DemoScenario, DemoSms } from '../../../packages/server/src/platform/demo.ts';

const MIME: Record<string, string> = {
  csv: 'text/csv',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
};

function asSms(value: unknown, index: number): DemoSms {
  if (typeof value !== 'object' || value === null) throw new TypeError(`sms.json[${index}] is not an object`);
  const sender: unknown = Reflect.get(value, 'sender');
  const text: unknown = Reflect.get(value, 'text');
  const receivedAt: unknown = Reflect.get(value, 'receivedAt') ?? Reflect.get(value, 'received_at');
  if (typeof sender !== 'string' || typeof text !== 'string' || typeof receivedAt !== 'string') {
    throw new TypeError(`sms.json[${index}] needs sender, text and receivedAt`);
  }
  return { sender, text, receivedAt };
}

/** sms.json is either a list or { messages: [...] }. */
function smsList(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  const messages: unknown = typeof raw === 'object' && raw !== null ? Reflect.get(raw, 'messages') : null;
  if (!Array.isArray(messages)) throw new TypeError('sms.json is not a list of SMS');
  return messages;
}

export async function loadScenario(dir: string): Promise<DemoScenario> {
  const text = await readFile(path.join(dir, 'sms.json'), 'utf8');
  const sms = smsList(JSON.parse(text))
    .map((m, i) => asSms(m, i))
    .toSorted((a, b) => Date.parse(a.receivedAt) - Date.parse(b.receivedAt));
  const files = await readdir(dir);
  const names = files.filter((f) => /\.(?:csv|xlsx|xls)$/iu.test(f)).toSorted();
  const statements = await Promise.all(
    names.map(async (fileName) => ({
      fileName,
      mimeType: MIME[fileName.toLowerCase().split('.').at(-1) ?? ''] ?? 'text/plain',
      bytes: new Uint8Array(await readFile(path.join(dir, fileName))),
    })),
  );
  if (sms.length === 0 && statements.length === 0) throw new Error(`${dir} has no SMS and no statements`);
  return { sms, statements };
}
