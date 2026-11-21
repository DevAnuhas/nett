/**
 * Reads generated scenarios from disk (for tests, the engine acceptance tests and the demo seed).
 * Validates shapes instead of trusting casts.
 */
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { SCENARIOS_DIR } from './build.ts';
import type { ExpectedJson } from './model.ts';

export interface ScenarioSms {
  sender: string;
  text: string;
  received_at: string;
}

const ROOT = path.resolve(import.meta.dirname, '../../..');

export function scenarioPath(scenario: string, file = ''): string {
  return path.join(ROOT, SCENARIOS_DIR, scenario, file);
}

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined;
}

/** Light structural check of expected.json (schemaVersion 1); the generator is the real contract. */
export function isExpectedJson(value: unknown): value is ExpectedJson {
  return (
    field(value, 'schemaVersion') === 1 &&
    typeof field(value, 'scenario') === 'string' &&
    Array.isArray(field(value, 'statements')) &&
    Array.isArray(field(value, 'replay')) &&
    Array.isArray(field(value, 'heldImports')) &&
    typeof field(value, 'peopleBalances') === 'object'
  );
}

export async function loadExpected(scenario: string): Promise<ExpectedJson> {
  const parsed: unknown = JSON.parse(await readFile(scenarioPath(scenario, 'expected.json'), 'utf8'));
  if (!isExpectedJson(parsed)) throw new TypeError(`${scenario}/expected.json is not schemaVersion 1`);
  return parsed;
}

export async function loadSms(scenario: string): Promise<ScenarioSms[]> {
  const parsed: unknown = JSON.parse(await readFile(scenarioPath(scenario, 'sms.json'), 'utf8'));
  if (!Array.isArray(parsed)) throw new TypeError(`${scenario}/sms.json is not an array`);
  return parsed.map((item: unknown) => {
    const sender = field(item, 'sender');
    const text = field(item, 'text');
    const receivedAt = field(item, 'received_at');
    if (typeof sender !== 'string' || typeof text !== 'string' || typeof receivedAt !== 'string') {
      throw new TypeError(`${scenario}/sms.json has a malformed entry`);
    }
    return { sender, text, received_at: receivedAt };
  });
}

/** Raw bytes of a scenario file (statements are always read as bytes, like an upload). */
export async function loadBytes(scenario: string, file: string): Promise<Uint8Array> {
  return new Uint8Array(await readFile(scenarioPath(scenario, file)));
}

export async function listScenarios(): Promise<string[]> {
  const entries = await readdir(path.join(ROOT, SCENARIOS_DIR), { withFileTypes: true });
  return entries.filter((e) => e.isDirectory()).map((e) => e.name);
}

function squash(text: string): string {
  return text.replaceAll(/\s+/gu, ' ').trim();
}

function sameJson(a: string, b: string): boolean {
  return JSON.stringify(JSON.parse(a)) === JSON.stringify(JSON.parse(b));
}

function sameContent(file: string, disk: Buffer, generated: string | Uint8Array): boolean {
  if (file.endsWith('.json')) return sameJson(disk.toString('utf8'), String(generated));
  if (file.endsWith('.md')) return squash(disk.toString('utf8')) === squash(String(generated));
  // Compare bytes, not objects: SheetJS's ArrayBuffer may come from another realm under vitest.
  return Buffer.compare(disk, Buffer.from(generated)) === 0;
}

/**
 * Generated files that differ from what is on disk: JSON by value and Markdown modulo whitespace
 * (the formatter owns their layout), statement files byte for byte.
 */
export async function staleFiles(
  files: readonly { path: string; content: string | Uint8Array }[],
): Promise<string[]> {
  const checks = await Promise.all(
    files.map(async (file) => {
      const disk = await readFile(path.join(ROOT, SCENARIOS_DIR, file.path));
      return sameContent(file.path, disk, file.content) ? null : file.path;
    }),
  );
  return checks.filter((p): p is string => p !== null);
}
