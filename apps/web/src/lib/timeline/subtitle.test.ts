import { describe, expect, it } from 'vitest';
import { rowSubtitle } from './subtitle';

describe('rowSubtitle', () => {
  it('drops what the Cash row already says: "Cash, untracked" over the Cash wallet leaves nothing', () => {
    expect(rowSubtitle('Cash, untracked', ['Cash, untracked', 'Cash'])).toBeNull();
  });

  it('drops a part equal to the title, whatever its case or spacing', () => {
    expect(rowSubtitle('Sample Bakery', ['sample  BAKERY', 'ComBank Everyday'])).toBe('ComBank Everyday');
  });

  it('drops a part whose every word was already said, by the title or an earlier part', () => {
    expect(rowSubtitle('Transfer to Sampath Savings', ['To Sampath Savings', 'ComBank Everyday'])).toBe(
      'ComBank Everyday',
    );
    expect(rowSubtitle('Sample Fuel', ['Transport', 'transport'])).toBe('Transport');
    expect(rowSubtitle('Lunch with Ama and Kamal', ['Ama and Kamal', 'Cash'])).toBe('Cash');
  });

  it('keeps a part that adds a word, whole: names are never cut', () => {
    expect(rowSubtitle('Kamal', ['Kamal owes me', 'Cash'])).toBe('Kamal owes me, Cash');
    expect(rowSubtitle('ComBank ATM', ['Cash', 'ComBank Everyday'])).toBe('Cash, ComBank Everyday');
  });

  it('leaves normal rows unchanged', () => {
    expect(rowSubtitle('Sample Supermarket', ['Groceries', 'ComBank savings'])).toBe(
      'Groceries, ComBank savings',
    );
    expect(rowSubtitle('Sample Mobile', ['Phone & internet, split with 3 people', 'Sampath Savings'])).toBe(
      'Phone & internet, split with 3 people, Sampath Savings',
    );
  });

  it('skips missing and blank parts, and gives null rather than an empty line', () => {
    expect(rowSubtitle('Sample Bakery', [null, '  ', 'Groceries'])).toBe('Groceries');
    expect(rowSubtitle('Sample Bakery', [])).toBeNull();
    expect(rowSubtitle('Sample Bakery', [null, ''])).toBeNull();
  });

  it('treats a plural as the same word: "Bank fees" under "Bank fee" says nothing new', () => {
    expect(rowSubtitle('Bank fee', ['Bank fees', 'ComBank Everyday'])).toBe('ComBank Everyday');
    expect(rowSubtitle('Sample Gift', ['Gifts', 'Cash'])).toBe('Cash');
    // Short words and double s are left alone: "Bus" is not the plural of "Bu", nor "Class" of "Clas".
    expect(rowSubtitle('Bu', ['Bus'])).toBe('Bus');
    expect(rowSubtitle('Sample Clas', ['Class'])).toBe('Class');
  });

  it('compares words across scripts and digits, not only ASCII', () => {
    expect(rowSubtitle('Café Sample', ['CAFÉ', 'Wallet 2'])).toBe('Wallet 2');
    expect(rowSubtitle('සාම්පල් කඩේ', ['සාම්පල් කඩේ', 'Cash'])).toBe('Cash');
  });
});
