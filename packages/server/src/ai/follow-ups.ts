/**
 * Follow-ups (docs/ai.md §5.4): what Nett asks before anything can be confirmed, in code's own
 * words except `unclear`, which carries the model's sentence. Each says what it is about in plain
 * text (never markup), with amounts through money.ts. Pure.
 */
import { formatShortDate } from '@nett/core/ledger/dates.ts';
import { formatMoney } from '@nett/core/money.ts';
import type { Currency, Minor } from '@nett/core/types.ts';
import type { FollowUp } from '../contracts-ai.ts';
import { plainText } from './text.ts';

/** A follow-up as stored: `about` names the new person a `new_person` follow-up asked about. */
export interface FollowUpRecord extends FollowUp {
  about: string | null;
}

/** The longest follow-up question shown (the model's own is cut to this). */
export const MAX_FOLLOW_UP = 200;

function rs(minor: Minor, currency: Currency): string {
  return formatMoney({ minor, currency });
}

function ask(kind: FollowUp['kind'], question: string, about: string | null = null): FollowUpRecord {
  return { kind, question: plainText(question, MAX_FOLLOW_UP), about };
}

export const followUps = {
  newPerson: (name: string): FollowUpRecord =>
    ask(
      'new_person',
      `Who is ${name}? Nett doesn't know them yet. Say if they're someone new, or which of your people they are.`,
      name,
    ),
  amountsDontAddUp: (got: Minor, payment: Minor, currency: Currency): FollowUpRecord =>
    ask(
      'amounts',
      `Your share and everyone else's add up to ${rs(got, currency)}, but the payment was ${rs(payment, currency)}. How much was each share?`,
    ),
  unreadableAmount: (currency: Currency): FollowUpRecord =>
    ask('amounts', `Nett couldn't read one of the amounts in ${currency}. How much was each share?`),
  personTwice: (name: string): FollowUpRecord =>
    ask('amounts', `${name} appears twice. How much was ${name}'s share?`),
  transferMismatch: (
    who: string,
    transfer: { minor: Minor; date: string },
    share: Minor,
    currency: Currency,
  ): FollowUpRecord =>
    ask(
      'amounts',
      `${who}'s payment of ${rs(transfer.minor, currency)} on ${formatShortDate(transfer.date)} doesn't match their share of ${rs(share, currency)}. How much was ${who}'s share?`,
    ),
  transferTwice: (transfer: { minor: Minor; date: string }, currency: Currency): FollowUpRecord =>
    ask(
      'amounts',
      `The payment of ${rs(transfer.minor, currency)} on ${formatShortDate(transfer.date)} can pay back only one share. Who sent it?`,
    ),
  cashMismatch: (who: string, cash: Minor, share: Minor, currency: Currency): FollowUpRecord =>
    ask(
      'amounts',
      `${who}'s cash (${rs(cash, currency)}) doesn't match their share (${rs(share, currency)}). How much was ${who}'s share?`,
    ),
  cashWithoutShare: (who: string, cash: Minor, currency: Currency): FollowUpRecord =>
    ask(
      'amounts',
      `${rs(cash, currency)} in cash from ${who} doesn't pay back a share of this payment. How much was ${who}'s share, and was it paid in cash?`,
    ),
  howPaidBack: (who: string): FollowUpRecord =>
    ask(
      'owes_or_gift',
      `Did ${who} pay you back for their share? Say how (a transfer or cash), or say they still owe it, or that it was a gift.`,
    ),
  whichCategory: (): FollowUpRecord =>
    ask('unclear', 'What was your share for? Name the category it belongs to.'),
  cashDate: (who: string): FollowUpRecord => ask('unclear', `When did ${who} give you the cash?`),
  model: (question: string): FollowUpRecord => ask('unclear', question),
} as const;

/** The follow-up as the contract shows it (never `about`). */
export function publicFollowUp(record: FollowUpRecord | null): FollowUp | null {
  return record === null ? null : { question: record.question, kind: record.kind };
}
