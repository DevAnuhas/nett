import { describe, expect, it } from 'vitest';
import { formatMoney, formatMoneyWhole, MINUS } from '@nett/core/money.ts';
import { amountRuns } from './amount-runs';

const amounts = (text: string) =>
  amountRuns(text)
    .filter((run) => run.amount)
    .map((run) => run.text);

describe('amountRuns', () => {
  it('finds the amounts core money writes into a sentence, sign and symbol included', () => {
    expect(amounts('8,823.456789 units at Rs 35.4554 (20 Nov)')).toStrictEqual(['Rs 35.4554']);
    expect(amounts('At Rs 50,000.00 a month you reach it in Mar 2027.')).toStrictEqual(['Rs 50,000.00']);
    expect(amounts(`Moved ${MINUS}Rs 12,345,678.90 and +Rs 12,345,678.90.`)).toStrictEqual([
      `${MINUS}Rs 12,345,678.90`,
      '+Rs 12,345,678.90',
    ]);
  });

  it('keeps every format core money produces whole', () => {
    const samples = [
      formatMoney({ minor: -1_234_567_890, currency: 'LKR' }),
      formatMoney({ minor: 1_234_567_890, currency: 'LKR' }, { sign: 'always' }),
      formatMoneyWhole({ minor: 14_649_299, currency: 'LKR' }),
      formatMoney({ minor: 350, currency: 'USD' }),
      formatMoney({ minor: 350, currency: 'USD' }, { code: true }),
      formatMoney({ minor: 1200, currency: 'JPY' }),
      formatMoney({ minor: 99, currency: 'AUD' }),
    ];
    for (const sample of samples) expect(amounts(`Paid ${sample} today`)).toStrictEqual([sample]);
  });

  it('returns the text unchanged, in order, so nothing is lost or duplicated', () => {
    const text = `Over the Rs 25,000.00 cap by ${MINUS}Rs 1,250.50, twice`;
    const runs = amountRuns(text);
    expect(runs.map((run) => run.text).join('')).toBe(text);
    expect(runs).toStrictEqual([
      { text: 'Over the ', amount: false },
      { text: 'Rs 25,000.00', amount: true },
      { text: ' cap by ', amount: false },
      { text: `${MINUS}Rs 1,250.50`, amount: true },
      { text: ', twice', amount: false },
    ]);
  });

  it('leaves prose without amounts as one run, and an empty string as none', () => {
    expect(amountRuns('Valued by you on 1 Oct')).toStrictEqual([
      { text: 'Valued by you on 1 Oct', amount: false },
    ]);
    expect(amountRuns('')).toStrictEqual([]);
  });

  it('does not take plain numbers, dates or percentages for amounts', () => {
    expect(amounts('Rs 200,000.00 at 9.00% a year, matures 15 Jan 2027')).toStrictEqual(['Rs 200,000.00']);
    expect(amounts('41 times · Aug–Nov 2026')).toStrictEqual([]);
  });
});
