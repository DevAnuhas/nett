/**
 * The answers a generated scenario gives its questions (expected.json `questions[].answer`), as
 * DemoAnswers the seed matches against Nett's open questions by date, amount and name.
 */
import type { DemoAnswer, ScenarioAnswer } from '../../../packages/server/src/platform/demo.ts';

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

/** The answers of an expected.json `questions` list. */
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
