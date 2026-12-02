/**
 * Loads a generated scenario (packages/core/test/fixtures/scenarios/<name>/, written by the
 * parsers builder's scripts/gen-scenarios.ts) as a DemoScenario: the SMS in receive order and the
 * statement exports in name order.
 */
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import type {
  DemoAnswer,
  DemoScenario,
  DemoSms,
  ScenarioAnswer,
} from '../../../packages/server/src/platform/demo.ts';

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

function stringProp(value: unknown, key: string): string | null {
  const v: unknown = typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined;
  return typeof v === 'string' ? v : null;
}

/** expected.json `answer` -> ScenarioAnswer; anything Nett cannot express as a custom answer is 'other'. */
export function toScenarioAnswer(value: unknown): ScenarioAnswer {
  const type = stringProp(value, 'type');
  const category = stringProp(value, 'category');
  const people: unknown =
    typeof value === 'object' && value !== null ? Reflect.get(value, 'people') : undefined;
  if ((type === 'categorize' || type === 'category_transfer') && category !== null) return { type, category };
  if (
    type === 'split' &&
    category !== null &&
    Array.isArray(people) &&
    people.every((p) => typeof p === 'string')
  ) {
    return { type, category, people };
  }
  const person = stringProp(value, 'person');
  if (type === 'person' && person !== null) return { type, person };
  const source = stringProp(value, 'source');
  if (type === 'income' && source !== null) return { type, source };
  const place = stringProp(value, 'place');
  if (type === 'investment' && place !== null) return { type, place };
  return { type: 'other' };
}

/** The answers of expected.json `questions`, matched later by date, amount and name. */
export function scenarioAnswers(expected: unknown): DemoAnswer[] {
  const questions: unknown =
    typeof expected === 'object' && expected !== null ? Reflect.get(expected, 'questions') : null;
  if (!Array.isArray(questions)) return [];
  return questions.flatMap((q: unknown): DemoAnswer[] => {
    const subject: unknown = typeof q === 'object' && q !== null ? Reflect.get(q, 'subject') : null;
    const answer: unknown = typeof q === 'object' && q !== null ? Reflect.get(q, 'answer') : null;
    const date = stringProp(subject, 'date');
    const name = stringProp(subject, 'merchant') ?? stringProp(subject, 'counterparty');
    const amount: unknown =
      typeof subject === 'object' && subject !== null ? Reflect.get(subject, 'amountMinor') : null;
    if (date === null || name === null || typeof amount !== 'number' || answer === null) return [];
    return [{ date, name, amountMinor: amount, answer: toScenarioAnswer(answer) }];
  });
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
  const expected: unknown = JSON.parse(await readFile(path.join(dir, 'expected.json'), 'utf8'));
  return { sms, statements, answers: scenarioAnswers(expected) };
}
