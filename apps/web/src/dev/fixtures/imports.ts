/** Statement import results: reconciled, held (every reason), failed, duplicate. Synthetic only. */
import type { ImportResult, ImportStatusView, ImportSummary } from '@nett/server/contracts.ts';
import { CARD, COMBANK, SAMPATH, lkr } from './common';

const emptySummary: ImportSummary = {
  rows: 0,
  skippedDuplicates: 0,
  beforeStart: 0,
  matchedEstimates: 0,
  created: 0,
  feesSplit: 0,
  feeLines: 0,
  transfersPaired: 0,
  refundsLinked: 0,
  fxReplaced: 0,
  flaggedNeverPosted: 0,
  questionsRaised: 0,
  openingAdjusted: false,
};

function importResult(
  partial: Pick<ImportResult, 'importId' | 'status'> & Partial<ImportResult>,
): ImportResult {
  return {
    account: COMBANK,
    bankCode: 'combank',
    format: 'combank-csv-v1',
    periodStart: '2026-11-01',
    periodEnd: '2026-11-30',
    opening: lkr('12,000.00'),
    closing: lkr('44,530.50'),
    ledgerClosing: null,
    difference: null,
    selfCheck: null,
    heldReason: null,
    summary: null,
    verifiedAsOf: null,
    createdAt: '2026-12-02T09:02:00+05:30',
    ...partial,
  };
}

export const importReconciled = importResult({
  importId: '0b3f1c2e-0007-4000-8000-000000000001',
  status: 'reconciled',
  ledgerClosing: lkr('44,530.50'),
  difference: lkr('0.00'),
  selfCheck: { ok: true, rowsChecked: 46 },
  summary: {
    ...emptySummary,
    rows: 46,
    matchedEstimates: 37,
    created: 9,
    feesSplit: 1,
    feeLines: 2,
    transfersPaired: 2,
    refundsLinked: 1,
    fxReplaced: 1,
    flaggedNeverPosted: 1,
    questionsRaised: 2,
  },
  verifiedAsOf: '2026-11-30',
});

export const importHeldRow = importResult({
  importId: '0b3f1c2e-0007-4000-8000-000000000002',
  status: 'held',
  account: SAMPATH,
  bankCode: 'sampath',
  format: 'sampath-xlsx-v1',
  periodStart: '2026-08-01',
  periodEnd: '2026-11-30',
  opening: lkr('150.00'),
  closing: lkr('99,850.00'),
  difference: lkr('1,250.00'),
  selfCheck: {
    ok: false,
    rowsChecked: 17,
    failure: {
      kind: 'row_balance',
      seq: 17,
      txnDate: '2026-11-12',
      description: 'eCom PAYPAL                    12345678',
      expected: lkr('99,850.00'),
      printed: lkr('101,100.00'),
      difference: lkr('1,250.00'),
    },
  },
  heldReason: {
    kind: 'self_check_failed',
    message: 'Row 17 prints a balance that does not follow from the rows above it.',
  },
});

export const importHeldGap = importResult({
  importId: '0b3f1c2e-0007-4000-8000-000000000003',
  status: 'held',
  periodStart: '2026-11-01',
  periodEnd: '2026-11-30',
  opening: lkr('12,000.00'),
  heldReason: {
    kind: 'opening_mismatch',
    message: 'This statement does not start where the last verified one ended.',
    statementOpening: lkr('12,000.00'),
    ledgerVerifiedBalance: lkr('18,450.00'),
    ledgerVerifiedAsOf: '2026-09-30',
    difference: lkr('-6,450.00'),
  },
  difference: lkr('-6,450.00'),
});

export const importHeldUnknown = importResult({
  importId: '0b3f1c2e-0007-4000-8000-000000000004',
  status: 'held',
  account: null,
  heldReason: {
    kind: 'unknown_account',
    message: 'nett does not know this account yet.',
    accountRef: '8000000009',
  },
});

export const importFailed = importResult({
  importId: '0b3f1c2e-0007-4000-8000-000000000005',
  status: 'failed',
  account: null,
  bankCode: null,
  format: null,
  periodStart: null,
  periodEnd: null,
  opening: null,
  closing: null,
});

export const importDuplicate = importResult({
  importId: null,
  status: 'duplicate_file',
  previousImportId: '0b3f1c2e-0007-4000-8000-000000000001',
  verifiedAsOf: '2026-11-30',
});

export const imports: Record<string, ImportResult> = {
  '0b3f1c2e-0007-4000-8000-000000000001': importReconciled,
  '0b3f1c2e-0007-4000-8000-000000000002': importHeldRow,
  '0b3f1c2e-0007-4000-8000-000000000003': importHeldGap,
  '0b3f1c2e-0007-4000-8000-000000000004': importHeldUnknown,
  '0b3f1c2e-0007-4000-8000-000000000005': importFailed,
};

export const importStatus: ImportStatusView = {
  trackFrom: null,
  imports: [importReconciled, importHeldRow, importHeldGap],
  accounts: [
    {
      id: COMBANK.id,
      name: COMBANK.name,
      verifiedAsOf: '2026-11-30',
      estimatedSince: '2026-12-01',
      pendingCount: 3,
    },
    { id: SAMPATH.id, name: SAMPATH.name, verifiedAsOf: '2026-11-30', estimatedSince: null, pendingCount: 0 },
    { id: CARD.id, name: CARD.name, verifiedAsOf: null, estimatedSince: '2026-11-24', pendingCount: 2 },
  ],
};

export const importStatusEmpty: ImportStatusView = { trackFrom: null, imports: [], accounts: [] };
