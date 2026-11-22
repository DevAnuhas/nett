/** People and what they owe. */
import 'server-only';
import { accounts } from '@nett/server';
import type { PersonBalance } from '@nett/server/contracts.ts';
import { load } from './load';
import type { Loaded } from './load';

export async function loadPeople(): Promise<Loaded<PersonBalance[]>> {
  return load({
    name: 'people.list',
    real: async (ctx) => accounts.getPeopleBalances(ctx),
    fixture: async (scenario) => {
      const f = await import('@/dev/fixtures');
      return scenario === 'empty' ? [] : f.people;
    },
  });
}
