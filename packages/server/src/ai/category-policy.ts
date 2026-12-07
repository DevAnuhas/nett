/** The model sees local refs. This module maps those refs back and applies the filing thresholds. */
import type { Currency, RuleAction } from '@nett/core/types.ts';
import type { AutoFileThresholds, CategoryDecision, CategoryDecisionRequest } from '../contracts-ai-model.ts';
import { CATEGORY_THRESHOLDS } from './config.ts';
import { nameTokens, scrubDescriptor, scrubText } from './scrub.ts';

export interface CategoryInput {
  descriptor: string;
  direction: 'out' | 'in';
  currency: Currency;
  ownerName: string | null;
  categories: readonly { id: string; name: string }[];
}

export interface CategorySubject {
  request: CategoryDecisionRequest;
  categoryIds: ReadonlyMap<string, string>;
}

export function categorySubject(input: CategoryInput): CategorySubject {
  const tokens = nameTokens(input.ownerName);
  const categoryIds = new Map<string, string>();
  const categories = input.categories.map(({ id, name }, index) => {
    const ref = `c${index + 1}`;
    categoryIds.set(ref, id);
    return { ref, name: scrubText(name, 80, tokens), description: null };
  });
  return {
    request: {
      descriptor: scrubDescriptor(input.descriptor, tokens),
      direction: input.direction,
      country: 'LK',
      currency: input.currency,
      categories,
    },
    categoryIds,
  };
}

export interface CategoryPlan {
  categoryId: string;
  scoreBps: number;
  autoFile: boolean;
}

/** Always offer the top category. A contrary human classification blocks an automatic write. */
export function categoryPlan(
  decision: CategoryDecision,
  categoryIds: ReadonlyMap<string, string>,
  latestTrusted: RuleAction | null,
  thresholds: AutoFileThresholds = CATEGORY_THRESHOLDS,
): CategoryPlan | null {
  const [top] = decision.categories;
  if (top === undefined) return null;
  const categoryId = categoryIds.get(top.ref);
  if (categoryId === undefined) return null;
  const agreesWithHuman =
    latestTrusted === null ||
    (latestTrusted.type === 'categorize' && latestTrusted.categoryId === categoryId);
  return {
    categoryId,
    scoreBps: top.scoreBps,
    autoFile:
      agreesWithHuman &&
      decision.needsOwnerBps < thresholds.needsOwnerBelowBps &&
      decision.businessKnownBps >= thresholds.businessKnownAtLeastBps &&
      top.scoreBps >= thresholds.categoryAtLeastBps,
  };
}
