import { formatMoney, formatMoneyWhole } from '@nett/core/money.ts';
import type { Money } from '@nett/core/types.ts';
import { describe, expect, it } from 'vitest';
import { siteLogoFiles } from '@/lib/institutions';
import { ACCOUNTS, ACCOUNTS_TOTAL, QUESTION, SAFE_TO_SPEND, TIMELINE } from './ledger';

const ROWS = [...ACCOUNTS, ...TIMELINE.rows];

function isWholeRupeeCents(amount: Money): boolean {
  return Number.isSafeInteger(amount.minor) && amount.currency === 'LKR';
}

/** The logo file of every row that shows a logo. */
function logoFiles(): string[] {
  return ROWS.map((row) => row.mark).flatMap((mark) => (mark.kind === 'logo' ? [mark.file] : []));
}

describe('the made-up ledger the website shows', () => {
  it('agrees with itself: what is left this cycle, over the days to payday, cut down to whole rupees', () => {
    const exact = Math.floor(SAFE_TO_SPEND.leftThisCycle.minor / SAFE_TO_SPEND.daysToPayday);
    expect(exact - (exact % 100)).toBe(SAFE_TO_SPEND.today.minor);
  });

  it('shows Safe to spend and what is left in whole rupees: an estimate has no cents', () => {
    const cents = [SAFE_TO_SPEND.today, SAFE_TO_SPEND.leftThisCycle, SAFE_TO_SPEND.afterSpend].map(
      (amount) => amount.minor % 100,
    );
    expect(cents).toStrictEqual([0, 0, 0]);
  });

  it('previews a Rs 850 spend in whole rupees', () => {
    expect(SAFE_TO_SPEND.today.minor - SAFE_TO_SPEND.afterSpend.minor).toBe(85_000);
  });

  it('sums the day’s spending from its money-out rows', () => {
    const out = TIMELINE.rows
      .filter((row) => row.kind === 'out')
      .reduce((sum, row) => sum + row.amount.minor, 0);
    expect(out).toBe(TIMELINE.spent.minor);
  });

  it('never shows more in the listed accounts than the total says there is', () => {
    const listed = ACCOUNTS.reduce((sum, row) => sum + row.amount.minor, 0);
    expect(listed).toBeLessThanOrEqual(ACCOUNTS_TOTAL.minor);
  });

  it('keeps every amount a whole number of cents, in rupees', () => {
    const amounts = [
      ...ROWS.map((row) => row.amount),
      SAFE_TO_SPEND.today,
      SAFE_TO_SPEND.leftThisCycle,
      SAFE_TO_SPEND.afterSpend,
      QUESTION.amount,
      ACCOUNTS_TOTAL,
      TIMELINE.spent,
    ];
    expect(amounts.filter((amount) => !isWholeRupeeCents(amount))).toStrictEqual([]);
  });

  it('formats as Nett does', () => {
    expect([formatMoneyWhole(SAFE_TO_SPEND.today), formatMoney(QUESTION.amount)]).toStrictEqual([
      'Rs 6,103',
      'Rs 5,321.40',
    ]);
  });

  it('gives a person their letters on the tile, never a category colour', () => {
    expect(TIMELINE.rows.find((row) => row.id === 'nimal')?.mark).toStrictEqual({
      kind: 'letters',
      letters: 'NF',
    });
  });

  it('gives an account its bank’s logo or the cash glyph, never a category colour', () => {
    expect(ACCOUNTS.map((row) => row.mark.kind)).toStrictEqual(['logo', 'logo', 'glyph']);
  });

  it('uses invented merchants and people: every merchant says it is a sample', () => {
    const merchants = [
      QUESTION.merchant,
      ...TIMELINE.rows.filter((row) => row.kind === 'out').map((row) => row.title),
    ];
    expect(merchants.filter((name) => !name.startsWith('Sample '))).toStrictEqual([]);
  });

  it('shows a logo only for a bank the website has a stored logo for', () => {
    const stored = new Set(siteLogoFiles());
    expect(logoFiles().filter((file) => !stored.has(file))).toStrictEqual([]);
  });

  it('gives each row its own id', () => {
    expect(new Set(ROWS.map((row) => row.id)).size).toBe(ROWS.length);
  });

  it('shows account numbers only as an invented ending', () => {
    const endings = ACCOUNTS.filter((row) => row.verified === true).map((row) => row.amountSupport);
    expect(endings).toStrictEqual(['···· 0001', '···· 0001']);
  });
});
