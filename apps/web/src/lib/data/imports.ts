/** Statement import results and per-account verification status. */
import 'server-only';
import { imports, NettError } from '@nett/server';
import type { ImportResult, ImportStatusView } from '@nett/server/contracts.ts';
import { load } from './load';
import type { Loaded } from './load';

export async function loadImport(importId: string): Promise<Loaded<ImportResult>> {
  return load({
    name: 'imports.get',
    real: async (ctx) => imports.getImport(ctx, importId),
    fixture: async () => {
      const f = await import('@/dev/fixtures');
      const found = f.imports[importId];
      if (found === undefined) throw new NettError('not_found', 'no such fixture import');
      return found;
    },
  });
}

export async function loadImportStatus(): Promise<Loaded<ImportStatusView>> {
  return load({
    name: 'imports.status',
    real: async (ctx) => imports.getImportStatus(ctx, { limit: 10 }),
    fixture: async (scenario) => {
      const f = await import('@/dev/fixtures');
      return scenario === 'empty' ? f.importStatusEmpty : f.importStatus;
    },
  });
}
