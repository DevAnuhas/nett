/** Reading a stored statement import back (engine/import-result.ts resultFromRow). */
import { describe, expect, it } from 'vitest';
import { resultFromRow } from '../../../src/engine/import-result.ts';
import type { ImportDbRow } from '../../../src/engine/import-result.ts';

/** A reconciled import as the database returns it; `summary` is the stored jsonb. */
function row(summary: unknown): ImportDbRow {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    account_id: '00000000-0000-4000-8000-000000000002',
    account_name: 'Sample savings',
    bank_code: 'testbank',
    format: 'test-v1',
    currency: 'LKR',
    period_start: new Date('2026-10-01T00:00:00Z'),
    period_end: new Date('2026-10-31T00:00:00Z'),
    opening_minor: '1000000',
    closing_minor: '900000',
    status: 'reconciled',
    self_check: {},
    ledger_closing_minor: '900000',
    difference_minor: '0',
    held_reason: null,
    summary,
    created_at: new Date('2026-11-02T04:30:00Z'),
  };
}

const COUNTS = {
  rows: 3,
  skippedDuplicates: 0,
  matchedEstimates: 1,
  created: 2,
  feesSplit: 0,
  feeLines: 0,
  transfersPaired: 0,
  refundsLinked: 0,
  fxReplaced: 0,
  flaggedNeverPosted: 0,
  questionsRaised: 2,
  openingAdjusted: false,
};

describe('resultFromRow', () => {
  it('reads a summary stored before the start date existed as nothing left out', () => {
    expect(resultFromRow(row(COUNTS)).summary).toStrictEqual({ ...COUNTS, beforeStart: 0 });
  });

  it('keeps the rows left out before the start', () => {
    expect(resultFromRow(row({ ...COUNTS, beforeStart: 4 })).summary).toStrictEqual({
      ...COUNTS,
      beforeStart: 4,
    });
  });
});
