/**
 * Words for an import result: what a reconciled import did, and why a held one stopped.
 * Pure: every HeldReason kind and every count is covered by tests.
 */
import { formatMoney } from '@nett/core/money.ts';
import type { Money } from '@nett/core/types.ts';
import type { ImportResult, ImportSummary } from '@nett/server/contracts.ts';
import { formatShortDate } from '@/lib/format/dates';

export interface SummaryLine {
  key: keyof ImportSummary;
  text: string;
  /** Needs the person: estimates that never posted, questions raised. */
  attention: boolean;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Only what happened, in the order a person cares about. Zero counts are left out. */
export function summaryLines(summary: ImportSummary): SummaryLine[] {
  const lines: SummaryLine[] = [];
  const add = (key: keyof ImportSummary, n: number, text: string, attention = false): void => {
    if (n > 0) lines.push({ key, text, attention });
  };
  add('rows', summary.rows, `${plural(summary.rows, 'row', 'rows')} checked against the running balance`);
  add(
    'matchedEstimates',
    summary.matchedEstimates,
    `${plural(summary.matchedEstimates, 'SMS estimate', 'SMS estimates')} confirmed`,
  );
  add(
    'created',
    summary.created,
    `${plural(summary.created, 'transaction', 'transactions')} added that no SMS had shown`,
  );
  add(
    'skippedDuplicates',
    summary.skippedDuplicates,
    `${plural(summary.skippedDuplicates, 'row was', 'rows were')} already in Nett from an earlier statement`,
  );
  add('feeLines', summary.feeLines, `${plural(summary.feeLines, 'bank fee', 'bank fees')} recorded`);
  add(
    'feesSplit',
    summary.feesSplit,
    `${plural(summary.feesSplit, 'ATM fee', 'ATM fees')} separated from the cash`,
  );
  add(
    'transfersPaired',
    summary.transfersPaired,
    `${plural(summary.transfersPaired, 'transfer', 'transfers')} between your accounts paired`,
  );
  add(
    'refundsLinked',
    summary.refundsLinked,
    `${plural(summary.refundsLinked, 'refund', 'refunds')} linked to the purchase`,
  );
  add(
    'fxReplaced',
    summary.fxReplaced,
    `${plural(summary.fxReplaced, 'foreign purchase', 'foreign purchases')} set to the rupee amount charged`,
  );
  add(
    'flaggedNeverPosted',
    summary.flaggedNeverPosted,
    `${plural(summary.flaggedNeverPosted, 'estimate', 'estimates')} never reached the statement`,
    true,
  );
  add(
    'questionsRaised',
    summary.questionsRaised,
    `${plural(summary.questionsRaised, 'question', 'questions')} for you`,
    true,
  );
  if (summary.openingAdjusted) {
    lines.push({
      key: 'openingAdjusted',
      text: 'Opening balance set from this first statement',
      attention: false,
    });
  }
  return lines;
}

export interface HeldFact {
  label: string;
  value: Money | string;
  emphasis?: boolean;
}

export interface HeldExplanation {
  /** The amount that does not add up, when there is one. */
  amount: Money | null;
  title: string;
  why: string;
  facts: HeldFact[];
  nextStep: string;
  /** Label for the one button that does the next step. */
  action: string;
  /**
   * A layout Nett learned read this file and it failed a check: while learning is on, the screen
   * also offers to learn the layout again (show the mismatch and ask).
   */
  relearn?: boolean;
}

function m(value: Money): string {
  return formatMoney(value);
}

/** Absolute difference for the headline: 'Rs 1,250.00 does not add up'. */
function magnitude(value: Money): Money {
  return { minor: Math.abs(value.minor), currency: value.currency };
}

function titleFor(amount: Money | null, fallback: string): string {
  return amount === null ? fallback : `Held: ${m(magnitude(amount))} doesn’t add up`;
}

/** Held for a reason that needs no numbers: what happened and what to do next. */
function plainHeld(
  reason: ImportResult['heldReason'],
  account: string,
  today: string,
): HeldExplanation | null {
  if (reason?.kind === 'older_than_verified') {
    return {
      amount: null,
      title: 'Held: already verified',
      why: `${account} is verified to ${formatShortDate(reason.verifiedAsOf, today)}, and this statement ends on ${formatShortDate(reason.lastRowDate, today)}. It has nothing new.`,
      facts: [],
      nextStep: 'Import a statement that ends after the verified date.',
      action: 'Import a newer statement',
    };
  }
  if (reason?.kind === 'account_not_named') {
    return {
      amount: null,
      title: 'Held: which account is this?',
      why: reason.message,
      facts: [],
      nextStep: 'Import the file again. Nett will ask which of your accounts it is for.',
      action: 'Import and choose the account',
      relearn: false,
    };
  }
  if (reason?.kind === 'unknown_account') {
    return {
      amount: null,
      title: 'Held: account not set up yet',
      why: `This statement is for account ${reason.accountRef}, which Nett does not know yet.`,
      facts: [],
      nextStep: 'Add it as an account, then import this file again.',
      action: 'Import another file',
    };
  }
  if (reason?.kind === 'before_track_from') {
    return {
      amount: null,
      title: 'Held: before Nett starts counting',
      why: `Nett starts counting from ${formatShortDate(reason.trackFrom, today)}, and this statement ends on ${formatShortDate(reason.lastRowDate, today)}. Nothing was imported.`,
      facts: [],
      nextStep: `Import a statement that covers ${formatShortDate(reason.trackFrom, today)} or later.`,
      action: 'Import another file',
    };
  }
  if (reason?.kind === 'bank_feed_overlap') {
    return {
      amount: null,
      title: 'Held: doesn’t match the bank feed',
      why: `The bank feed added a payment to ${account} that this statement shows differently, or not at all. Nett imported nothing rather than count a payment twice.`,
      facts: [],
      nextStep: `Check the bank feed payments on ${account} for these dates. Void any that this statement doesn’t show, then import this file again.`,
      action: 'Import the file again',
    };
  }
  if (reason?.kind === 'currency_mismatch') {
    return {
      amount: null,
      title: 'Held: different currency',
      why: 'The statement is in a different currency from the account it names.',
      facts: [],
      nextStep: 'Check you picked the right statement for this account.',
      action: 'Import another file',
    };
  }
  return null;
}

/**
 * A file read by a layout Nett learned that failed a check (D-131). The row and the difference
 * come from the self-check when there is one; the words never blame the bank, because Nett's
 * reading of the columns may be what is wrong.
 */
function learnedHeld(
  result: ImportResult,
  reason: { message: string; line: number | null },
): HeldExplanation {
  const failure = result.selfCheck?.failure;
  const facts: HeldFact[] =
    failure === undefined
      ? []
      : [
          {
            label: failure.kind === 'closing' ? 'The rows add up to' : 'The rows above add up to',
            value: failure.expected,
          },
          {
            label: failure.kind === 'closing' ? 'The statement closes at' : 'The statement prints',
            value: failure.printed,
          },
          { label: 'Difference', value: failure.difference, emphasis: true },
        ];
  return {
    amount: failure?.difference ?? null,
    title: titleFor(failure?.difference ?? null, 'Held: this file doesn’t check out'),
    why: reason.message,
    facts,
    nextStep:
      reason.line === null
        ? 'Check the file. If it is right, Nett read its layout wrong: learn the layout again, or add these payments by hand.'
        : `Look at row ${reason.line} of the file. If it is right, Nett read its layout wrong: learn the layout again, or add these payments by hand.`,
    action: 'Import another file',
    relearn: true,
  };
}

export function heldExplanation(result: ImportResult, today: string): HeldExplanation {
  const reason = result.heldReason;
  const failure = result.selfCheck?.failure;
  const account = result.account?.name ?? 'this account';
  if (reason?.kind === 'format_check_failed') return learnedHeld(result, reason);

  if (failure?.kind === 'row_balance') {
    return {
      amount: failure.difference,
      title: titleFor(failure.difference, 'Held: the file doesn’t add up'),
      why: `Row ${failure.seq} (${formatShortDate(failure.txnDate, today)}, ${failure.description.replaceAll(/\s+/gu, ' ')}) prints a balance that the rows above it do not produce.`,
      facts: [
        { label: 'The rows above add up to', value: failure.expected },
        { label: 'The statement prints', value: failure.printed },
        { label: 'Difference', value: failure.difference, emphasis: true },
      ],
      nextStep:
        'Download the statement again and import the fresh file. If the same row is wrong, the bank’s export is at fault: keep this file and ask the bank.',
      action: 'Import a fresh file',
    };
  }
  if (failure?.kind === 'closing') {
    return {
      amount: failure.difference,
      title: titleFor(failure.difference, 'Held: the file doesn’t add up'),
      why: 'The rows do not reach the closing balance the statement prints.',
      facts: [
        { label: 'The rows add up to', value: failure.expected },
        { label: 'The statement closes at', value: failure.printed },
        { label: 'Difference', value: failure.difference, emphasis: true },
      ],
      nextStep: 'Download the statement again and import the fresh file.',
      action: 'Import a fresh file',
    };
  }
  if (reason?.kind === 'opening_mismatch') {
    return {
      amount: reason.difference,
      title: titleFor(reason.difference, 'Held: the opening balance does not match'),
      why: `This statement does not start where the verified history of ${account} ends. Usually a statement in between is missing.`,
      facts: [
        { label: 'This statement opens at', value: reason.statementOpening },
        {
          label: `Verified by Nett on ${formatShortDate(reason.ledgerVerifiedAsOf, today)}`,
          value: reason.ledgerVerifiedBalance,
        },
        { label: 'Difference', value: reason.difference, emphasis: true },
      ],
      nextStep: `Import the statement that covers the days after ${formatShortDate(reason.ledgerVerifiedAsOf, today)} first, then this one again.`,
      action: 'Import the missing statement',
    };
  }
  if (reason?.kind === 'closing_mismatch') {
    return {
      amount: reason.difference,
      title: titleFor(reason.difference, 'Held: the closing balance does not match'),
      why: 'After applying every row, Nett’s ledger would not close where the statement does. This is Nett’s fault, not yours, and it has been recorded.',
      facts: [
        { label: 'The statement closes at', value: reason.statementClosing },
        { label: 'Nett would close at', value: reason.ledgerClosing },
        { label: 'Difference', value: reason.difference, emphasis: true },
        ...reason.suspects.slice(0, 3).map((s, i) => ({ label: i === 0 ? 'Rows to look at' : '', value: s })),
      ],
      nextStep: 'Nothing was changed. Try again later, or ask your agent to look at the rows above.',
      action: 'Import another file',
    };
  }
  const plain = plainHeld(reason, account, today);
  if (plain !== null) return plain;
  // self_check_failed without row detail, or no reason given.
  return {
    amount: result.difference,
    title: titleFor(result.difference, 'Held: the file doesn’t add up'),
    why: reason?.message ?? 'The statement does not add up with itself.',
    facts: [],
    nextStep: 'Download the statement again and import the fresh file.',
    action: 'Import a fresh file',
  };
}
