// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ImportResult } from '@nett/server/contracts.ts';
import type { ImportStep } from '@/lib/actions/imports';
import type { ActionResult } from '@/lib/data/result';
import { ChooseAccount } from './choose-account';
import { HeldResult } from './held-result';

const ACCOUNT = { id: '00000000-0000-4000-8000-000000000001', name: 'Sample savings' };
const ACCOUNTS = [ACCOUNT];
const SEVERAL = [ACCOUNT, { id: '00000000-0000-4000-8000-000000000002', name: 'Sample current' }];

function statementFile(): File {
  return new File(['Date,Narration,Debit,Credit,Balance\n'], 'sample-bank-nov.csv', { type: 'text/csv' });
}

function heldLearned(): ImportResult {
  return {
    importId: '00000000-0000-4000-8000-0000000000aa',
    status: 'held',
    account: null,
    bankCode: 'samplebank',
    format: 'learned-csv-v1',
    periodStart: null,
    periodEnd: null,
    opening: null,
    closing: null,
    ledgerClosing: null,
    difference: null,
    selfCheck: null,
    heldReason: { kind: 'format_check_failed', message: 'Synthetic.', check: 'totals', line: null },
    summary: null,
    verifiedAsOf: null,
    createdAt: '2026-12-09T04:30:00.000Z',
  };
}

describe('<ChooseAccount> (a file that names no account: ask, never guess)', () => {
  afterEach(() => {
    cleanup();
  });

  it('imports the same file into the account the person chooses', async () => {
    const importAction = vi.fn<(data: FormData) => Promise<ActionResult<ImportStep>>>(async () => ({
      ok: false,
      error: { code: 'invalid_input', title: 'Synthetic', message: 'Synthetic.', retryable: false },
    }));
    render(
      <ChooseAccount
        password={null}
        file={statementFile()}
        accounts={ACCOUNTS}
        onCancel={vi.fn<() => void>()}
        importAction={importAction}
      />,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Import into this account' }));
    });
    const sent = importAction.mock.calls[0]?.[0];
    expect(sent?.get('accountId')).toBe(ACCOUNT.id);
    expect(sent?.get('statement')).toBeInstanceOf(File);
  });

  it('chooses none of several accounts for the person: nothing is sent until they pick one', async () => {
    const importAction = vi.fn<(data: FormData) => Promise<ActionResult<ImportStep>>>();
    render(
      <ChooseAccount
        password={null}
        file={statementFile()}
        accounts={SEVERAL}
        onCancel={vi.fn<() => void>()}
        importAction={importAction}
      />,
    );
    const button = screen.getByRole('button', { name: 'Import into this account' });
    await act(async () => {
      fireEvent.click(button);
    });
    expect([button.hasAttribute('disabled'), importAction.mock.calls.length]).toStrictEqual([true, 0]);
  });
});

describe('<HeldResult> for a learned layout', () => {
  afterEach(() => {
    cleanup();
  });

  it('offers to learn the layout again only while learning is on', () => {
    render(<HeldResult result={heldLearned()} today="2026-12-09" learningOn />);
    expect(screen.getByRole('link', { name: 'Choose the file again to learn its layout' })).toBeDefined();
    cleanup();
    render(<HeldResult result={heldLearned()} today="2026-12-09" />);
    expect(screen.queryByRole('link', { name: 'Choose the file again to learn its layout' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Import another file' })).toBeDefined();
  });
});
