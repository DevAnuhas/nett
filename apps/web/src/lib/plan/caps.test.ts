import { describe, expect, it } from 'vitest';
import { capRemoval, capRestore, removedCapMessage } from './caps';

const GROCERIES = {
  categoryId: '0b3f1c2e-0005-4000-8000-0000000000e1',
  name: 'Groceries',
  cap: { minor: 4_000_000, currency: 'LKR' },
};

describe('removing a cap, with Undo', () => {
  it('removes it, and Undo sets the same cap again', () => {
    expect([capRemoval(GROCERIES), capRestore(GROCERIES)]).toStrictEqual([
      { section: 'cap', categoryId: GROCERIES.categoryId, capMinor: null },
      { section: 'cap', categoryId: GROCERIES.categoryId, capMinor: 4_000_000 },
    ]);
  });

  it('says which cap went, in the app’s words', () => {
    expect(removedCapMessage(GROCERIES)).toBe('Removed the Groceries cap');
  });
});
