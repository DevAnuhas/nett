/** Rules created from answers, by agents and by hand. */
import 'server-only';
import { review } from '@nett/server';
import type { RuleView } from '@nett/server/contracts.ts';
import { load } from './load';
import type { Loaded } from './load';

export async function loadRules(): Promise<Loaded<RuleView[]>> {
  return load({
    name: 'rules.list',
    real: async (ctx) => review.listRules(ctx),
    fixture: async (scenario) => {
      const f = await import('@/dev/fixtures');
      return scenario === 'empty' ? [] : f.rules;
    },
  });
}
