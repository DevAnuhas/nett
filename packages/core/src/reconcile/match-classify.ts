/** Classifying a matched estimate by its statement row (the row names the payee better than the SMS). */
import { classificationOrigin, classify } from '../rules/classify.ts';
import type { StatementRow } from '../types.ts';
import type { ImportPlanInput, MatchClassification } from './import-types.ts';
import { rowMerchant } from './row-context.ts';
import type { PendingLine } from './types.ts';

/** Rules / templates / history on the row's own description, for an estimate still waiting on a question. */
export function classifyByRow(
  input: ImportPlanInput,
  line: PendingLine,
  row: StatementRow,
): MatchClassification | null {
  if (line.unclassified !== true) return null;
  const c = classify(
    {
      accountId: input.place.id,
      direction: row.amount < 0 ? 'debit' : 'credit',
      amountMinor: Math.abs(row.amount),
      merchant: rowMerchant(input.rowClasses[row.seq]) ?? line.merchant,
      description: row.description,
    },
    input.context.classify,
  );
  if (c.source === 'none') return null;
  return {
    action: c.action,
    classifiedVia: classificationOrigin(c, input.context.classify),
    ruleId: c.source === 'rule' ? c.ruleId : null,
    appliedRuleIds: c.appliedRuleIds,
    templateId: c.source === 'template' ? c.templateId : null,
    projectId: c.projectId,
    confidence: c.confidence,
  };
}
