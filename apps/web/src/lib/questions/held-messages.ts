/** One line about a bank message Nett held over a possible bank feed duplicate (D-128). Pure. */
import { formatMoney } from '@nett/core/money.ts';
import type { HeldBankMessage } from '@nett/server/contracts.ts';
import { formatShortDate } from '@/lib/format/dates';

/** 'Rs 1,201.00 out on 3 Dec', 'Rs 800.00 in on 3 Dec', or 'A bank message' before facts were kept. */
export function heldMessageSummary(message: Pick<HeldBankMessage, 'amount' | 'date'>, today: string): string {
  if (message.amount === null) return 'A bank message';
  const money = formatMoney({ ...message.amount, minor: Math.abs(message.amount.minor) });
  const direction = message.amount.minor < 0 ? 'out' : 'in';
  return message.date === null
    ? `${money} ${direction}`
    : `${money} ${direction} on ${formatShortDate(message.date, today)}`;
}
