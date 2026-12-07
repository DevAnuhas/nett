import 'server-only';
import { cache } from 'react';
import { recurring } from '@nett/server';
import type { RecurringCharges } from '@nett/server/recurring.ts';
import { load } from './load';

export const loadRecurringCharges = cache(async () =>
  load<RecurringCharges>({
    name: 'recurring.charges',
    real: recurring.listRecurringCharges,
    fixture: () => ({ suggestions: [], confirmed: [] }),
  }),
);
