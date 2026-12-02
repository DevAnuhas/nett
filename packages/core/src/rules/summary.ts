/** Human summaries of rules: 'Description contains "K PERERA" on ComBank -> Rent'. */
import type { Rule, RuleAction } from '../types.ts';

const FIELD: Record<Rule['matchField'], string> = { description: 'Description', merchant: 'Merchant' };
const OP: Record<Rule['matchOp'], string> = {
  contains: 'contains',
  starts_with: 'starts with',
  equals: 'is',
};
const MISSING = '(deleted place)';

/** What the action does, in words. `names` maps place/project ids to display names. */
export function actionLabel(action: RuleAction, names: ReadonlyMap<string, string>): string {
  const name = (id: string): string => names.get(id) ?? MISSING;
  switch (action.type) {
    case 'categorize': {
      return name(action.categoryId);
    }
    case 'person': {
      return name(action.personId);
    }
    case 'split': {
      return `${name(action.categoryId)}, split with ${action.shares.map((s) => name(s.personId)).join(', ')}`;
    }
    case 'transfer': {
      return `Transfer to ${name(action.toAccountId)}`;
    }
    case 'income': {
      return `Income: ${name(action.incomeAccountId)}`;
    }
    case 'tag': {
      return `Tag: ${name(action.projectId)}`;
    }
    default: {
      return MISSING;
    }
  }
}

export function ruleSummary(
  rule: Pick<Rule, 'matchField' | 'matchOp' | 'pattern' | 'accountId' | 'action'>,
  names: ReadonlyMap<string, string>,
): string {
  const scope = rule.accountId === null ? '' : ` on ${names.get(rule.accountId) ?? MISSING}`;
  return `${FIELD[rule.matchField]} ${OP[rule.matchOp]} "${rule.pattern}"${scope} -> ${actionLabel(rule.action, names)}`;
}
