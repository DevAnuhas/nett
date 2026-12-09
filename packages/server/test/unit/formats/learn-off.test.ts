/**
 * With learning switched off nothing is read, built or sent (docs/learned-formats.md §2.5): the
 * use-case refuses `ai_unavailable` off before it touches the database (its one audit row aside)
 * or the model port.
 */
import { describe, expect, it } from 'vitest';
import { bytesOf, SAMPLE_BANK_CSV, SAMPLE_BANK_LAYOUT } from '@nett/core/formats/fixtures/statements.ts';
import type { AiPorts } from '../../../src/contracts-ai-model.ts';
import type { Ctx, Sql } from '../../../src/db.ts';
import { learnStatementFormat, LEARN_DEPS } from '../../../src/formats/learn-statement.ts';
import { learnOffer } from '../../../src/formats/offer.ts';

/** A database that records what was asked of it and answers nothing. */
function recordingSql(touched: string[]): Sql {
  const handler: ProxyHandler<() => null> = {
    apply: () => {
      touched.push('query');
      throw new Error('no database in a unit test');
    },
    get: (_target, property) => {
      touched.push(String(property));
      throw new Error('no database in a unit test');
    },
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a stand-in that refuses every use
  return new Proxy(() => null, handler) as unknown as Sql;
}

describe('learnStatementFormat with the switch off', () => {
  it('refuses before reading, building or sending anything', async () => {
    const touched: string[] = [];
    const calls: string[] = [];
    const ports: AiPorts = {
      model: {
        decideCategory: async () => {
          throw new Error('unused');
        },
        readExplanation: async () => {
          throw new Error('unused');
        },
      },
      formats: {
        learnSmsTemplate: async () => {
          calls.push('learn sms');
          throw new Error('unused');
        },
        learnStatementLayout: async () => {
          calls.push('learn');
          return {
            value: SAMPLE_BANK_LAYOUT,
            usage: { model: 'gpt-6-luna', inputTokens: 1, outputTokens: 1, latencyMs: 1 },
          };
        },
      },
    };
    const run = learnStatementFormat(
      recordingSql(touched),
      {
        actor: { type: 'web', userId: crypto.randomUUID() },
        audit: { action: 'web.learn_statement_format' },
      },
      ports,
      {
        input: {
          fileName: 'statement.csv',
          bytes: bytesOf(SAMPLE_BANK_CSV),
          mimeType: 'text/csv',
          accountId: crypto.randomUUID(),
          via: 'test',
          now: new Date('2026-12-09T10:00:00+05:30'),
        },
        deps: LEARN_DEPS,
      },
    );
    await expect(run).rejects.toMatchObject({ code: 'ai_unavailable', detail: { reason: 'off' } });
    expect(calls).toStrictEqual([]);
    // Only the refusal's audit row tried the database.
    expect(touched).toStrictEqual(['begin']);
  });
});

describe('learnOffer with the switch off', () => {
  it('offers nothing and reads nothing', async () => {
    const touched: string[] = [];
    const ctx = { tx: recordingSql(touched) };
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only tx is reachable, and it refuses every use
    const offer = await learnOffer(ctx as unknown as Ctx, null, {
      fileName: 'x.csv',
      bytes: bytesOf(SAMPLE_BANK_CSV),
    });
    expect(offer).toBeNull();
    expect(touched).toStrictEqual([]);
  });
});
