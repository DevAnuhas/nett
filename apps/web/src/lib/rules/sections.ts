/**
 * The Rules screen's two lists (the iPhone app's, owner 4 Dec: "Rules, Undone section, web too"):
 * active rules newest first, and undone rules apart, most recently undone first, instead of
 * hidden. Pure.
 */
import type { RuleView } from '@nett/server/contracts.ts';

export interface RuleSections {
  active: RuleView[];
  undone: RuleView[];
}

function newestFirst(a: string, b: string): number {
  return Date.parse(b) - Date.parse(a);
}

export function ruleSections(rules: readonly RuleView[]): RuleSections {
  return {
    active: rules.filter((r) => r.active).toSorted((a, b) => newestFirst(a.createdAt, b.createdAt)),
    undone: rules
      .filter((r) => !r.active)
      .toSorted((a, b) => newestFirst(a.undoneAt ?? a.createdAt, b.undoneAt ?? b.createdAt)),
  };
}
