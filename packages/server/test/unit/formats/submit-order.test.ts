/**
 * The upload entry's order with learning off (docs/learned-formats.md §2.5): the offer's switch is
 * checked before any transaction is opened for it, so an upload with no account chosen opens only
 * the import's, as the web did before. A database that records and refuses every use shows it.
 */
import { describe, expect, it } from 'vitest';
import { bytesOf, SAMPLE_BANK_CSV } from '@nett/core/formats/fixtures/statements.ts';
import type { Sql } from '../../../src/db.ts';
import { submitStatement } from '../../../src/formats/submit.ts';

/** A database that records each use in `order` and refuses it. */
function recordingSql(order: string[]): Sql {
  const refuse = (what: string): never => {
    order.push(`database ${what}`);
    throw new Error('no database in a unit test');
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a stand-in that refuses every use
  return new Proxy(() => null, {
    apply: () => refuse('query'),
    get: (_target, property) => refuse(String(property)),
  }) as unknown as Sql;
}

describe('submitStatement with learning off', () => {
  it('checks the offer’s switch before opening any transaction, and opens only the import’s', async () => {
    const order: string[] = [];
    const actor = { type: 'web', userId: crypto.randomUUID() } as const;
    const run = submitStatement(recordingSql(order), actor, null, {
      input: {
        fileName: 'statement.csv',
        bytes: bytesOf(SAMPLE_BANK_CSV),
        mimeType: 'text/csv',
        via: 'test',
        now: new Date('2026-12-09T10:00:00+05:30'),
      },
      deps: {
        readPdf: async () => {
          throw new Error('a CSV is never sent to the PDF reader');
        },
        interactive: true,
        importAudit: { action: 'test.import_statement' },
        learn: { caller: { actor, audit: { action: 'web.learn_statement_format' } } },
        offer: {
          on: () => {
            order.push('switch');
            return false;
          },
          gateOpen: async () => true,
        },
        on: () => false,
      },
    });
    await expect(run).rejects.toThrow('no database in a unit test');
    // The switch first; then only the import: its transaction, and the audit row of its failure
    // (this database refuses everything). Before the fix the offer opened one of its own first.
    expect(order).toStrictEqual(['switch', 'database begin', 'database begin']);
  });
});
