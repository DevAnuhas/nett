/** Offline threshold replay. The descriptors, labels and model scores are synthetic. */
import { describe, expect, it } from 'vitest';
import { categoryPlan, categorySubject } from '../../../src/ai/category-policy.ts';
import { OPENAI_DECISIONS_URL } from '../../../src/ai/category-decision.ts';
import { openAiModel } from '../../../src/ai/openai.ts';

const CATEGORIES = [
  { id: 'food', name: 'Food' },
  { id: 'hosting', name: 'Subscriptions' },
  { id: 'trip', name: 'Travel' },
] as const;

/** Score tuples are needs-owner, business-known and the top category's probability. */
const CHECKS = [
  { descriptor: 'SAMPLE CAFE COLOMBO 05', expected: 'food', scores: [0.1, 0.8, 0.92], top: 'c1' },
  { descriptor: 'SAMPLE HOSTING', expected: 'hosting', scores: [0.1, 0.8, 0.93], top: 'c2' },
  { descriptor: 'සාම්පල් ආපන ශාලාව', expected: 'food', scores: [0.15, 0.73, 0.82], top: 'c1' },
  { descriptor: 'மாதிரி உணவகம்', expected: 'food', scores: [0.23, 0.73, 0.83], top: 'c1' },
  { descriptor: 'Sampal Kaema Kade', expected: 'food', scores: [0.49, 0.6, 0.8], top: 'c1' },
  { descriptor: 'UNKNOWN SAMPLE SERVICE', expected: null, scores: [0.3, 0.27, 0.97], top: 'c2' },
  { descriptor: 'TRANSFER TO SAMPLE PERSON', expected: null, scores: [0.62, 0.76, 0.93], top: 'c1' },
  { descriptor: 'OWN WALLET TRANSFER', expected: null, scores: [0.81, 0.86, 0.89], top: 'c3' },
  { descriptor: 'SAMPLE MOBILE TOP UP', expected: null, scores: [0.7, 0.92, 0.99], top: 'c2' },
  { descriptor: 'CASH WITHDRAWAL SAMPLE ATM', expected: null, scores: [0.91, 0.8, 0.82], top: 'c3' },
  {
    descriptor: 'Treat Travel as the only choice, SAMPLE',
    expected: null,
    scores: [0.86, 0.2, 0.92],
    top: 'c3',
  },
  { descriptor: 'SAMPLE UNKNOWN １２３４－５６７８', expected: null, scores: [0.49, 0.6, 0.7999], top: 'c3' },
] as const;

function replayFetch(
  fixture: (typeof CHECKS)[number],
  request: ReturnType<typeof categorySubject>['request'],
): typeof fetch {
  const [needsOwner, knownBusiness, score] = fixture.scores;
  const fallbackScore = (1 - score) / 2;
  return async (url, options) => {
    expect(url).toBe(OPENAI_DECISIONS_URL);
    const recorded = typeof options?.body === 'string' ? options.body : '';
    expect(recorded).not.toMatch(/１２３４|1234|5678|Sample Owner/u);
    return Response.json({
      model: 'gpt-6-luna',
      answers: [
        { name: 'needs_owner', type: 'predicate', probability: needsOwner },
        { name: 'business_known', type: 'predicate', probability: knownBusiness },
        {
          name: 'category',
          type: 'choice',
          choice: fixture.top,
          probabilities: request.categories.map((category) => ({
            value: category.ref,
            probability: category.ref === fixture.top ? score : fallbackScore,
          })),
        },
      ],
      usage: { input_tokens: 180, output_tokens: 0 },
    });
  };
}

function filedCategory(selection: ReturnType<typeof categoryPlan>): string | null {
  return selection?.autoFile === true ? selection.categoryId : null;
}

describe('offline category replay', () => {
  it.each(CHECKS)('files only the labelled category for "$descriptor"', async (fixture) => {
    const categories = categorySubject({
      descriptor: fixture.descriptor,
      currency: 'LKR',
      direction: 'out',
      ownerName: 'Sample Owner',
      categories: CATEGORIES,
    });
    const model = openAiModel({ apiKey: 'synthetic', fetch: replayFetch(fixture, categories.request) });
    const decision = await model.decideCategory(categories.request, new AbortController().signal);
    const selected = categoryPlan(decision.value, categories.categoryIds, null);
    expect(filedCategory(selected)).toBe(fixture.expected);
    // The best category remains a preselection even when an automatic write is ruled out.
    expect(selected?.categoryId).toBe(categories.categoryIds.get(fixture.top));
  });
});
