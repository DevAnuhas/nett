/** The Add sheet's lists, read when it opens (fresh each time, so new places and projects show). */
import 'server-only';
import { accounts, planning } from '@nett/server';
import { load } from './load';
import type { Loaded } from './load';
import { activeProjects, PICKER_KINDS, toPickerData } from './picker';
import type { AddFormData } from './types';

export async function loadAddForm(): Promise<Loaded<AddFormData>> {
  return load({
    name: 'entries.addForm',
    real: async (ctx, viewer) => {
      const places = await accounts.listAccounts(ctx, { kinds: PICKER_KINDS });
      const plan = await planning.getPlan(ctx);
      return {
        picker: toPickerData(places),
        projects: activeProjects(plan.projects),
        timeZone: viewer.timeZone,
      };
    },
    fixture: async (scenario, viewer) => {
      const f = await import('@/dev/fixtures');
      const plan = scenario === 'empty' ? f.planEmpty : f.plan;
      return { picker: f.pickerData, projects: activeProjects(plan.projects), timeZone: viewer.timeZone };
    },
  });
}
