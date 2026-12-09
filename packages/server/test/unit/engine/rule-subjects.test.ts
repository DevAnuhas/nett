/** What a rule or a question group may match on, without a database. Synthetic data only. */
import { describe, expect, it } from 'vitest';
import type { TxnSnapshot } from '../../../src/engine/reclassify.ts';
import { subjectFrom } from '../../../src/engine/rule-subjects.ts';

const BANK = '11111111-1111-4111-8111-111111111111';

function posting(patch: Partial<TxnSnapshot> = {}): TxnSnapshot {
  return {
    id: crypto.randomUUID(),
    kind: 'purchase',
    source: 'agent',
    state: 'estimated',
    merchant: null,
    description: 'Bank feed movement',
    ruleId: null,
    projectId: null,
    purchaseDate: '2026-12-03',
    lines: [
      {
        id: 'bank-line',
        accountId: BANK,
        kind: 'bank',
        systemRole: null,
        amount: -700,
        currency: 'LKR',
        clearState: 'pending',
        statementBacked: true,
      },
      {
        id: 'counter-line',
        accountId: '22222222-2222-4222-8222-222222222222',
        kind: 'expense',
        systemRole: 'uncategorised',
        amount: 700,
        currency: 'LKR',
        clearState: null,
        statementBacked: false,
      },
    ],
    ...patch,
  };
}

const row = (patch: { description?: string; source?: string; feed_created?: boolean } = {}) => ({
  transaction_id: 'any',
  description: '',
  source: 'agent',
  feed_created: true,
  ...patch,
});

describe('the rule subject of a bank feed posting', () => {
  it('has none when the feed gave no description, so no rule or group can file every nameless one', () => {
    expect(subjectFrom(posting(), row())).toBeNull();
  });

  it('has its merchant when the feed named it, and the statement row once a statement confirmed it', () => {
    expect(
      subjectFrom(posting({ merchant: 'SAMPLE KIOSK', description: 'Sample kiosk' }), row()),
    ).toMatchObject({
      merchant: 'SAMPLE KIOSK',
      direction: 'debit',
    });
    expect(subjectFrom(posting(), row({ description: 'PURCHASE SAMPLE KIOSK' }))).toMatchObject({
      description: 'PURCHASE SAMPLE KIOSK',
    });
  });

  it('keeps a manual entry without a merchant matchable by its words', () => {
    expect(
      subjectFrom(
        posting({ source: 'manual', description: 'Sample bookshop' }),
        row({ source: 'manual', feed_created: false }),
      ),
    ).toMatchObject({ description: 'Sample bookshop' });
  });
});
