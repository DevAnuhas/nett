import { describe, expect, it } from 'vitest';
import { personStanding } from './person.ts';

describe('personStanding', () => {
  it('says who owes whom, with a positive amount', () => {
    expect(personStanding('Kamal', { minor: 220_000, currency: 'LKR' })).toStrictEqual({
      text: 'Kamal owes you',
      amount: { minor: 220_000, currency: 'LKR' },
      settles: 'they_paid_me',
    });
    expect(personStanding('Nimal', { minor: -250_000, currency: 'LKR' })).toStrictEqual({
      text: 'You owe Nimal',
      amount: { minor: 250_000, currency: 'LKR' },
      settles: 'i_paid_them',
    });
  });

  it('is all square at zero or with no balance yet', () => {
    expect(personStanding('Ama', { minor: 0, currency: 'LKR' }).settles).toBeNull();
    expect(personStanding('Ama', null).text).toBe('All square');
  });
});
