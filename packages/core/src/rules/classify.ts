/**
 * Classification order for a new money-out/in line (ARCHITECTURE.md §6.3):
 * (1) active rules, most specific first; (2) shared-bill templates; (3) merchant history (last 3
 * agree). Built-ins (4) and the question (5) are decided by the caller, which knows the row class.
 */
import type { ClassifiedVia, Rule, RuleAction } from '../types.ts';
import { actionFits, compareRules, historyAgreement, ruleMatches, templateMatches } from './match.ts';
import type { ClassifySubject, PlaceCurrencies, SharedBillTemplate } from './match.ts';

export const CONFIDENCE = {
  rule: 95,
  pairing: 95,
  template: 90,
  builtin: 90,
  history: 80,
  ownPlaceAlias: 85,
  person: 85,
  income: 75,
  unknown: 30,
} as const;

/** A classifying action (tag rules only add a project). */
export type ClassifyingAction = Exclude<RuleAction, { type: 'tag' }>;

export interface ClassifyContext {
  rules: readonly Rule[];
  templates: readonly SharedBillTemplate[];
  /** Normalised merchant -> its most recent classifications (most recent first). */
  history: ReadonlyMap<string, readonly RuleAction[]>;
  /** Each money place's currency: a transfer never files a payment across currencies (actionFits). */
  placeCurrencies: PlaceCurrencies;
}

interface Common {
  /** Project added by a matching tag rule (or null). */
  projectId: string | null;
  /** Every rule that applied (classifying rule first, then the tag rule); each counts a hit. */
  appliedRuleIds: string[];
}

export type Classification =
  | (Common & { source: 'rule'; ruleId: string; action: ClassifyingAction; confidence: number })
  | (Common & {
      source: 'template';
      templateId: string;
      action: Extract<RuleAction, { type: 'split' }>;
      confidence: number;
    })
  | (Common & { source: 'history'; action: ClassifyingAction; confidence: number })
  | (Common & { source: 'none' });

/** Rules have their own authorship check. Legacy and agent-made templates never teach history. */
export function classificationOrigin(
  result: Exclude<Classification, { source: 'none' }>,
  context: ClassifyContext,
): Extract<ClassifiedVia, 'rule' | 'template' | 'history' | 'unknown'> {
  if (result.source !== 'template') return result.source;
  return context.templates.some(
    (template) => template.id === result.templateId && template.authoredByOwner === true,
  )
    ? 'template'
    : 'unknown';
}

function isClassifying(action: RuleAction): action is ClassifyingAction {
  return action.type !== 'tag';
}

export function classify(subject: ClassifySubject, ctx: ClassifyContext): Classification {
  const matching = ctx.rules
    .filter((r) => ruleMatches(r, subject) && actionFits(r.action, subject, ctx.placeCurrencies))
    .toSorted(compareRules);
  const classifying = matching.find((r) => isClassifying(r.action));
  const tag = matching.find((r) => r.action.type === 'tag');
  const projectId = tag?.action.type === 'tag' ? tag.action.projectId : null;
  const tagIds = tag ? [tag.id] : [];

  if (classifying && isClassifying(classifying.action)) {
    return {
      source: 'rule',
      ruleId: classifying.id,
      action: classifying.action,
      confidence: CONFIDENCE.rule,
      projectId,
      appliedRuleIds: [classifying.id, ...tagIds],
    };
  }
  const template = ctx.templates.find((t) => templateMatches(t, subject));
  if (template) {
    return {
      source: 'template',
      templateId: template.id,
      action: {
        type: 'split',
        categoryId: template.myCategoryId,
        myWeight: template.myWeight,
        shares: template.shares.map((s) => ({ personId: s.personId, weight: s.weight })),
      },
      confidence: CONFIDENCE.template,
      projectId,
      appliedRuleIds: tagIds,
    };
  }
  const recent = subject.merchant === null ? undefined : ctx.history.get(subject.merchant);
  const agreed = recent ? historyAgreement(recent) : null;
  if (agreed && isClassifying(agreed) && actionFits(agreed, subject, ctx.placeCurrencies)) {
    return {
      source: 'history',
      action: agreed,
      confidence: CONFIDENCE.history,
      projectId,
      appliedRuleIds: tagIds,
    };
  }
  return { source: 'none', projectId, appliedRuleIds: tagIds };
}
