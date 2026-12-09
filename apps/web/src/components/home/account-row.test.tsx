// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { AccountSummary, AccountVerification } from '@nett/server/contracts.ts';
import { AccountGroups } from './account-groups';
import { AccountRow } from './account-row';

const TODAY = '2026-12-02';
const LKR = (minor: number) => ({ minor, currency: 'LKR' });

function verification(partial: Partial<AccountVerification>): AccountVerification {
  return {
    verifiedAsOf: null,
    verifiedBalance: null,
    pendingCount: 0,
    estimatedSince: null,
    balanceKnown: true,
    ...partial,
  };
}

function place(partial: Partial<AccountSummary> & Pick<AccountSummary, 'id' | 'name'>): AccountSummary {
  return {
    kind: 'bank',
    currency: 'LKR',
    bankCode: null,
    numberMasked: '••0001',
    systemRole: null,
    isSpendable: true,
    icon: null,
    archived: false,
    balances: [LKR(4_218_050)],
    verification: verification({ verifiedAsOf: '2026-11-30' }),
    lastCountedOn: null,
    valueAsOf: null,
    ...partial,
  };
}

/** Known only from SMS: −Rs 4,520.00 moved since 13 Nov, no statement anchors it. */
const SMS_ONLY = place({
  id: 'sms-only',
  name: 'Sample Bank Current',
  balances: [LKR(-452_000)],
  verification: verification({ pendingCount: 3, estimatedSince: '2026-11-13', balanceKnown: false }),
});
const NOTHING_MOVED = {
  ...SMS_ONLY,
  balances: [LKR(0)],
  verification: verification({ balanceKnown: false }),
};
const KNOWN = place({ id: 'known', name: 'Sample Everyday' });
const LONG = place({
  id: 'long',
  name: 'Wickramasinghearachchige Everyday Savings Account',
  balances: [LKR(1_234_567_890)],
});
const TWO_UNKNOWN = [KNOWN, SMS_ONLY, { ...SMS_ONLY, id: 'sms-2' }];
const ONLY_KNOWN = [KNOWN];
const ONLY_UNKNOWN = [SMS_ONLY];

function renderRow(account: AccountSummary) {
  return render(
    <ul>
      <AccountRow account={account} today={TODAY} />
    </ul>,
  );
}

function slot(container: HTMLElement, name: string): HTMLElement | null {
  return container.querySelector<HTMLElement>(`[data-slot="${name}"]`);
}

/** The figure side of the first name-and-amount row: its last child. */
function figureText(container: HTMLElement): string | null {
  return slot(container, 'name-amount-row')?.lastElementChild?.textContent ?? null;
}

/** What a screen reader reads after the link's name, element by element. */
function descriptions(link: HTMLElement): string[] {
  return (link.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.querySelector(`[id="${id}"]`)?.textContent ?? `missing ${id}`);
}

describe('<AccountRow>: a balance no statement anchors (N6)', () => {
  afterEach(() => {
    cleanup();
  });

  it('says "Balance unknown" as the figure, never the movement', () => {
    const { container } = renderRow(SMS_ONLY);
    expect(figureText(container)).toBe('Balance unknown');
    expect(slot(container, 'name-amount-row')?.querySelector('.nett-amount')).toBeNull();
  });

  it('puts the movement on its own line under the name, signed, with since when', () => {
    const { container } = renderRow(SMS_ONLY);
    expect(slot(container, 'unknown-balance-note')?.textContent).toBe('−Rs 4,520.00 since 13 Nov');
    expect(slot(container, 'unknown-balance-note')?.querySelector('.nett-amount')?.textContent).toBe(
      '−Rs 4,520.00',
    );
  });

  it('says nothing has been tracked when nothing has moved yet', () => {
    const { container } = renderRow(NOTHING_MOVED);
    expect(figureText(container)).toBe('Balance unknown');
    expect(slot(container, 'unknown-balance-note')?.textContent).toBe('Nothing tracked yet');
  });

  it('shows no "No statement yet" chip beside it', () => {
    renderRow(SMS_ONLY);
    expect(screen.queryByText('No statement yet')).toBeNull();
  });

  it('carries "Import a statement" inside its own row, beside the row link, never nested in it', () => {
    renderRow(SMS_ONLY);
    const rowLink = screen.getByRole('link', { name: 'Sample Bank Current' });
    const importLink = screen.getByRole('link', { name: 'Import a statement' });
    expect(importLink.getAttribute('href')).toBe('/import');
    expect(rowLink.contains(importLink)).toBe(false);
    expect(importLink.closest('li')).toBe(rowLink.closest('li'));
    // Read with the account it is for: several rows can offer it.
    expect(importLink.getAttribute('aria-describedby')).toBe(rowLink.getAttribute('aria-labelledby'));
  });

  it('reads the figure and the movement with the account, before what kind of place it is', () => {
    renderRow(SMS_ONLY);
    expect(descriptions(screen.getByRole('link', { name: 'Sample Bank Current' }))).toStrictEqual([
      'Balance unknown',
      '−Rs 4,520.00 since 13 Nov',
      'Bank account ••0001',
    ]);
  });
});

describe('<AccountRow>: a known balance', () => {
  afterEach(() => {
    cleanup();
  });

  it('shows the balance as the figure and offers no import', () => {
    const { container } = renderRow(KNOWN);
    expect(figureText(container)).toBe('Rs 42,180.50');
    expect(screen.queryByRole('link', { name: 'Import a statement' })).toBeNull();
    expect(slot(container, 'unknown-balance-note')).toBeNull();
  });

  it('reads the balance with the account, then what it is and how fresh', () => {
    renderRow(KNOWN);
    expect(descriptions(screen.getByRole('link', { name: 'Sample Everyday' }))).toStrictEqual([
      'Rs 42,180.50',
      'Bank account ••0001Verified to 30 Nov',
    ]);
  });

  it('keeps a long name and an eight-digit figure in the wrapping name-and-amount row', () => {
    const { container } = renderRow(LONG);
    expect(slot(container, 'name-amount-row')?.className).toContain('flex-wrap');
    expect(slot(container, 'name-amount-row')?.firstElementChild?.textContent).toBe(LONG.name);
    expect(figureText(container)).toBe('Rs 12,345,678.90');
  });
});

describe('<AccountGroups>: what a total covers (N6)', () => {
  afterEach(() => {
    cleanup();
  });

  it('says how many places the total leaves out, under the total, with no footnote', () => {
    const { container } = render(<AccountGroups accounts={TWO_UNKNOWN} today={TODAY} />);
    expect(figureText(container)).toBe('Total Rs 42,180.502 accounts not counted');
    expect(screen.queryByText(/not in this total/u)).toBeNull();
  });

  it('says nothing more when every place is counted', () => {
    render(<AccountGroups accounts={ONLY_KNOWN} today={TODAY} />);
    expect(screen.queryByText(/not counted/u)).toBeNull();
  });

  it('still says what is left out when no place in the group is counted', () => {
    const { container } = render(<AccountGroups accounts={ONLY_UNKNOWN} today={TODAY} />);
    expect(figureText(container)).toBe('1 account not counted');
  });
});
