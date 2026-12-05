/**
 * The explanation call's output (docs/ai.md §5.2, contracts-ai-model.ts ExplanationOutput): the
 * strict JSON schema the Responses API holds the model to (Structured Outputs), and the decoder that
 * holds the answer to the same schema again in code. The answer is untrusted: anything the schema
 * would not allow is malformed (`invalid_output`), never repaired. What the values mean is checked
 * next, by validate.ts. Pure.
 *
 * Strict mode's rules (OpenAI Structured Outputs): every object lists every property as required and
 * sets additionalProperties false; a field that may be absent is a union with null; `pattern`,
 * `enum` and `maxItems` are honoured. Lengths are not, so validate.ts caps text.
 */
import type { ExplanationOutput } from '../contracts-ai-model.ts';
import type { ShareRelation } from '../contracts-ai.ts';
import { MODEL_AMOUNT_PATTERN } from './amounts.ts';
import { EXPLAIN_SETTINGS } from './config.ts';
import { MAX_SPLIT_PEOPLE } from './memory-split.ts';

/** How a remembered offer splits the next bill: equal weights, these amounts' proportions, or none. */
export const SPLIT_METHODS = ['equal', 'same_proportions', 'fixed_amounts', 'none'] as const;
export type SplitMethod = (typeof SPLIT_METHODS)[number];

export const SHARE_RELATIONS: readonly ShareRelation[] = ['owes', 'gift', 'already_paid'];

/** The name the schema is sent under (`text.format.name`). */
export const EXPLANATION_SCHEMA_NAME = 'nett_explanation';

const amount = { type: 'string', pattern: MODEL_AMOUNT_PATTERN } as const;
const nullableString = { type: ['string', 'null'] } as const;

function object(properties: Record<string, unknown>): Record<string, unknown> {
  return { type: 'object', additionalProperties: false, required: Object.keys(properties), properties };
}

/** The strict JSON schema, field for field as ExplanationOutput names them. */
export const EXPLANATION_SCHEMA: Readonly<Record<string, unknown>> = object({
  understood: { type: 'boolean' },
  category: nullableString,
  my_share: amount,
  shares: {
    type: 'array',
    maxItems: MAX_SPLIT_PEOPLE,
    items: object({
      person: { type: 'string' },
      amount,
      relation: { type: 'string', enum: [...SHARE_RELATIONS] },
      settled_by_transaction_id: nullableString,
      settled_in_cash: { type: 'boolean' },
    }),
  },
  link_transaction_ids: { type: 'array', maxItems: EXPLAIN_SETTINGS.windowMax, items: { type: 'string' } },
  new_cash_entries: {
    type: 'array',
    maxItems: MAX_SPLIT_PEOPLE,
    items: object({ person: { type: 'string' }, amount, date: nullableString }),
  },
  remember: {
    anyOf: [
      object({
        fact: { type: 'string' },
        merchant: nullableString,
        people: { type: 'array', maxItems: MAX_SPLIT_PEOPLE, items: { type: 'string' } },
        split_method: { type: 'string', enum: [...SPLIT_METHODS] },
      }),
      { type: 'null' },
    ],
  },
  follow_up_question: nullableString,
});

/** The model's answer did not match the schema. `code` names what, for the AI log; never content. */
export class MalformedOutputError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(`malformed model output: ${code}`);
    this.name = 'MalformedOutputError';
    this.code = code;
  }
}

type Json = Record<string, unknown>;

const AMOUNT = new RegExp(MODEL_AMOUNT_PATTERN, 'u');

function fail(code: string): never {
  throw new MalformedOutputError(code);
}

function isJson(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function record(value: unknown, keys: readonly string[], where: string): Json {
  if (!isJson(value)) return fail(`${where}_not_object`);
  const json = value;
  const present = Object.keys(json);
  if (present.length !== keys.length || !keys.every((k) => Object.hasOwn(json, k))) {
    fail(`${where}_keys`);
  }
  return json;
}

function str(value: unknown, where: string): string {
  return typeof value === 'string' ? value : fail(`${where}_not_string`);
}

function strOrNull(value: unknown, where: string): string | null {
  return value === null ? null : str(value, where);
}

function bool(value: unknown, where: string): boolean {
  return typeof value === 'boolean' ? value : fail(`${where}_not_boolean`);
}

function amountText(value: unknown, where: string): string {
  const text = str(value, where);
  return AMOUNT.test(text) ? text : fail(`${where}_not_amount`);
}

function list(value: unknown, max: number, where: string): unknown[] {
  if (!Array.isArray(value)) fail(`${where}_not_array`);
  return value.length <= max ? value : fail(`${where}_too_many`);
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], where: string): T {
  const found = allowed.find((a) => a === value);
  return found ?? fail(`${where}_not_allowed`);
}

function share(value: unknown): ExplanationOutput['shares'][number] {
  const s = record(
    value,
    ['person', 'amount', 'relation', 'settled_by_transaction_id', 'settled_in_cash'],
    'share',
  );
  return {
    person: str(s.person, 'share_person'),
    amount: amountText(s.amount, 'share_amount'),
    relation: oneOf(s.relation, SHARE_RELATIONS, 'share_relation'),
    settled_by_transaction_id: strOrNull(s.settled_by_transaction_id, 'share_settled_by'),
    settled_in_cash: bool(s.settled_in_cash, 'share_settled_in_cash'),
  };
}

function cashEntry(value: unknown): ExplanationOutput['new_cash_entries'][number] {
  const c = record(value, ['person', 'amount', 'date'], 'cash');
  return {
    person: str(c.person, 'cash_person'),
    amount: amountText(c.amount, 'cash_amount'),
    date: strOrNull(c.date, 'cash_date'),
  };
}

function remember(value: unknown): ExplanationOutput['remember'] {
  if (value === null) return null;
  const r = record(value, ['fact', 'merchant', 'people', 'split_method'], 'remember');
  return {
    fact: str(r.fact, 'remember_fact'),
    merchant: strOrNull(r.merchant, 'remember_merchant'),
    people: list(r.people, MAX_SPLIT_PEOPLE, 'remember_people').map((p) => str(p, 'remember_person')),
    split_method: oneOf(r.split_method, SPLIT_METHODS, 'remember_split_method'),
  };
}

/** The answer decoded exactly as the schema allows, or MalformedOutputError. */
export function decodeExplanationOutput(value: unknown): ExplanationOutput {
  const o = record(
    value,
    [
      'understood',
      'category',
      'my_share',
      'shares',
      'link_transaction_ids',
      'new_cash_entries',
      'remember',
      'follow_up_question',
    ],
    'output',
  );
  return {
    understood: bool(o.understood, 'understood'),
    category: strOrNull(o.category, 'category'),
    my_share: amountText(o.my_share, 'my_share'),
    shares: list(o.shares, MAX_SPLIT_PEOPLE, 'shares').map((s) => share(s)),
    link_transaction_ids: list(o.link_transaction_ids, EXPLAIN_SETTINGS.windowMax, 'links').map((l) =>
      str(l, 'link'),
    ),
    new_cash_entries: list(o.new_cash_entries, MAX_SPLIT_PEOPLE, 'cash_entries').map((c) => cashEntry(c)),
    remember: remember(o.remember),
    follow_up_question: strOrNull(o.follow_up_question, 'follow_up_question'),
  };
}
