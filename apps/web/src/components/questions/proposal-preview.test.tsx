// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { ProposalDraft } from '@nett/server/contracts-ai.ts';
import { ProposalPreview } from './proposal-preview';

const TODAY = '2026-12-04';
const AMA = {
  kind: 'existing',
  personId: '0b3f1c2e-0004-4000-8000-0000000000d1',
  name: 'Ama Perera',
} as const;

const DRAFTS: readonly ProposalDraft[] = [
  {
    kind: 'repayment',
    transactionId: '0b3f1c2e-0003-4000-8000-0000000000a1',
    date: '2026-11-26',
    description: 'SAMPLE TRANSFER',
    person: AMA,
    amount: { minor: 200_000, currency: 'LKR' },
  },
  {
    kind: 'cash',
    date: '2025-12-30',
    person: AMA,
    amount: { minor: 50_000, currency: 'LKR' },
    direction: 'they_paid_me',
    accountId: '0b3f1c2e-0001-4000-8000-000000000004',
    accountName: 'Cash',
  },
];

describe('<ProposalPreview>', () => {
  afterEach(() => {
    cleanup();
  });

  it('dates each draft as the rest of Nett does, never as a raw ISO date', () => {
    render(<ProposalPreview drafts={DRAFTS} today={TODAY} />);
    const preview = screen.getByRole('list', { name: 'Proposal preview' });
    expect(preview.textContent).toContain('Link SAMPLE TRANSFER (26 Nov) as Ama Perera’s repayment');
    expect(preview.textContent).toContain('Ama Perera paid you · Rs 500.00 · Cash · 30 Dec 2025');
    expect(preview.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}/u);
  });
});
