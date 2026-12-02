/** Who owes whom, in words, from a person place's balance (+ they owe me, - I owe them). Pure. */
import type { Money } from '@nett/core/types.ts';

export interface Standing {
  text: string;
  amount: Money;
  /** The settlement that would clear it, or null when nothing is owed. */
  settles: 'they_paid_me' | 'i_paid_them' | null;
}

export function personStanding(name: string, balance: Money | null): Standing {
  const minor = balance?.minor ?? 0;
  const currency = balance?.currency ?? 'LKR';
  const amount = { minor: Math.abs(minor), currency };
  if (minor > 0) return { text: `${name} owes you`, amount, settles: 'they_paid_me' };
  if (minor < 0) return { text: `You owe ${name}`, amount, settles: 'i_paid_them' };
  return { text: 'All square', amount, settles: null };
}
