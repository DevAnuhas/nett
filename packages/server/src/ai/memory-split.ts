/**
 * A remembered split's shape (contracts-ai.ts RememberedSplitInput, docs/ai.md §5.5, §7): the rule
 * action's split without its type. Weights are non-negative whole numbers with at least one above
 * zero (`allocate`'s rule, as a rule's split), so the split scales to the next bill exactly. This
 * checks the shape only; whether the ids are the person's category and people is checked against
 * their places where the split is used (memory.ts), as rule actions are. Pure.
 */
import type { RememberedSplitInput } from '../contracts-ai.ts';
import { NettError } from '../errors.ts';
import { isUuid } from '../platform/validate.ts';

/** People one remembered split may name: as many as a shared bill. */
export const MAX_SPLIT_PEOPLE = 12;
/** The largest weight, as the web's and MCP's split inputs allow. */
export const MAX_SPLIT_WEIGHT = 1000;

function invalid(message: string): NettError {
  return new NettError('invalid_input', message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function weight(value: unknown, what: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > MAX_SPLIT_WEIGHT) {
    throw invalid(`${what} must be a whole number from 0 to ${MAX_SPLIT_WEIGHT}`);
  }
  return value;
}

function share(value: unknown, index: number): { personId: string; weight: number } {
  if (!isRecord(value) || !isUuid(value.personId)) throw invalid(`share ${index + 1} needs a person`);
  return { personId: value.personId.toLowerCase(), weight: weight(value.weight, 'a weight') };
}

/** The split, ids lower-cased and unknown keys dropped, or `invalid_input` in words. */
export function parseRememberedSplit(input: unknown): RememberedSplitInput {
  if (!isRecord(input)) throw invalid('a remembered split needs a category, your weight and people');
  if (!isUuid(input.categoryId)) throw invalid('a remembered split needs a category');
  const myWeight = weight(input.myWeight, 'your weight');
  const { shares: raw } = input;
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_SPLIT_PEOPLE) {
    throw invalid(`a remembered split names 1 to ${MAX_SPLIT_PEOPLE} people`);
  }
  const shares = raw.map((value, index) => share(value, index));
  if (new Set(shares.map((s) => s.personId)).size !== shares.length) {
    throw invalid('a person appears twice in the split');
  }
  if (myWeight === 0 && shares.every((s) => s.weight === 0)) {
    throw invalid('at least one weight must be above zero');
  }
  return { categoryId: input.categoryId.toLowerCase(), myWeight, shares };
}
