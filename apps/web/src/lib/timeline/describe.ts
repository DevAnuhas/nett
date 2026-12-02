/** Plain words for a transaction's state and FX rate in the detail sheet. Pure. */
import type { TransactionDetail } from '@nett/server/contracts.ts';

export interface StateLine {
  kind: 'verified' | 'estimated' | 'attention' | 'neutral';
  text: string;
}

const REVIEW_TEXT: Record<string, string> = {
  never_posted: 'Never reached the statement',
  cancel_ambiguous: 'A cancellation matched more than one purchase',
  amount_mismatch: 'The statement amount differs from the SMS',
  possible_duplicate: 'May be a duplicate',
  unrouted: 'The SMS named an account nett does not know',
};

const SOURCE_TEXT: Record<TransactionDetail['source'], string> = {
  sms: 'Estimated from an SMS',
  manual: 'Estimated: entered by hand',
  agent: 'Estimated: added by your agent',
  photo: 'Estimated: from a receipt photo',
  statement: 'Estimated',
  system: 'Estimated',
};

export function stateLine(
  detail: Pick<TransactionDetail, 'state' | 'source' | 'reviewReason' | 'voidReason' | 'lines'>,
): StateLine {
  if (detail.state === 'void') {
    return { kind: 'neutral', text: `Void: ${detail.voidReason ?? 'never happened'}` };
  }
  if (detail.state === 'needs_review') {
    const reason =
      detail.reviewReason === null ? 'Needs a look' : (REVIEW_TEXT[detail.reviewReason] ?? 'Needs a look');
    return { kind: 'attention', text: reason };
  }
  if (detail.state === 'estimated') return { kind: 'estimated', text: SOURCE_TEXT[detail.source] };
  const cleared = detail.lines.some((l) => l.clearState === 'cleared');
  return { kind: 'verified', text: cleared ? 'Confirmed by a statement' : 'Confirmed' };
}

/** '346.00 per USD' from parts-per-million, without floating point. */
export function formatRate(ratePpm: number, from: string, to: string): string {
  const whole = Math.floor(ratePpm / 1_000_000);
  const cents = Math.floor((ratePpm % 1_000_000) / 10_000);
  const symbol = to === 'LKR' ? 'Rs ' : `${to} `;
  return `${symbol}${whole.toLocaleString('en-US')}.${String(cents).padStart(2, '0')} per ${from}`;
}
