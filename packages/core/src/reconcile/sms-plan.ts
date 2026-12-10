/**
 * The pure SMS planner (ARCHITECTURE.md §5.1 steps 4-5): routing, join-before-create, ATM fee
 * split, credits, own-transfer pairing, declines linked to retries, cancellations.
 */
import { cancelAmbiguousQuestion, routeAccountQuestion } from '../questions/drafts.ts';
import { textKey } from '../rules/text.ts';
import { daysBetween } from '../ledger/dates.ts';
import { sameAttempt, smsDate } from './sms-kit.ts';
import { planAtm, planPurchase, planTransferish } from './sms-money.ts';
import type { ActionableSms, OpenAuth, SmsPlan, SmsPlanInput } from './sms-types.ts';
import type { PlaceInfo } from './types.ts';

/** Cancellations void an open authorisation from the last 7 days. */
export const CANCEL_WINDOW_DAYS = 7;

function unrouted(
  input: SmsPlanInput,
  ref: Extract<ActionableSms, { account: unknown }>['account'],
): SmsPlan {
  return {
    kind: 'unrouted',
    question: {
      draft: routeAccountQuestion({
        env: input.context.env,
        bankCode: input.bankCode,
        bankName: input.bankName,
        ref: ref ?? { kind: 'card_last4', value: '????' },
        candidates: input.routeCandidates,
        originalId: input.originalId,
      }),
    },
  };
}

function planDeclined(input: SmsPlanInput, sms: Extract<ActionableSms, { type: 'declined' }>): SmsPlan {
  const placeId = input.place?.id ?? null;
  const retry = input.recentPurchases.find((p) => p.placeId !== placeId && sameAttempt(p, sms));
  return {
    kind: 'event',
    event: {
      kind: 'declined',
      accountId: placeId,
      merchant: sms.merchant,
      amountMinor: sms.amount.minor,
      currency: sms.amount.currency,
      occurredAt: sms.occurredAt,
      resolution: retry ? 'linked' : 'none',
      linkedTransactionId: retry?.transactionId ?? null,
    },
    voidTransactionId: null,
    question: null,
  };
}

function startsWithPrefix(auth: OpenAuth, prefix: string): boolean {
  const p = textKey(prefix);
  if (p.length === 0) return false;
  return (
    (auth.merchant !== null && textKey(auth.merchant).startsWith(p)) ||
    textKey(auth.description).startsWith(p)
  );
}

function planCancelled(
  input: SmsPlanInput,
  place: PlaceInfo,
  sms: Extract<ActionableSms, { type: 'cancelled' }>,
): SmsPlan {
  const today = smsDate(input, input.receivedAt);
  const recent = input.openAuths
    .filter((a) => {
      const age = daysBetween(a.date, today);
      return age >= 0 && age <= CANCEL_WINDOW_DAYS;
    })
    .toSorted((a, b) => ((a.occurredAt ?? a.date) < (b.occurredAt ?? b.date) ? 1 : -1));
  const matching = recent.filter((a) => startsWithPrefix(a, sms.merchantPrefix));
  const event = {
    kind: 'cancelled' as const,
    accountId: place.id,
    // A cancel whose merchant did not read names none: the event shows 'the merchant' (D-140).
    merchant: sms.merchantPrefix === '' ? null : sms.merchantPrefix,
    amountMinor: null,
    currency: null,
    occurredAt: input.receivedAt,
  };
  if (matching.length === 1 && matching[0]) {
    const [only] = matching;
    return {
      kind: 'event',
      event: { ...event, resolution: 'voided', linkedTransactionId: only.transactionId },
      voidTransactionId: only.transactionId,
      question: null,
    };
  }
  const candidates = (matching.length > 1 ? matching : recent).slice(0, 3);
  return {
    kind: 'event',
    event: { ...event, resolution: 'question', linkedTransactionId: null },
    voidTransactionId: null,
    question: {
      draft: cancelAmbiguousQuestion({
        env: input.context.env,
        merchantPrefix: sms.merchantPrefix,
        placeName: place.name,
        eventId: input.originalId,
        candidates: candidates.map((a) => ({
          transactionId: a.transactionId,
          amount: a.amount,
          merchant: a.merchant ?? a.description,
          date: a.date,
        })),
      }),
    },
  };
}

export function planSms(input: SmsPlanInput): SmsPlan {
  const sms = input.parsed;
  if (sms.type === 'declined') return planDeclined(input, sms);
  const { place } = input;
  if (place === null) return unrouted(input, sms.account);
  switch (sms.type) {
    case 'card_purchase': {
      return planPurchase(input, place, sms);
    }
    case 'atm_withdrawal': {
      return planAtm(input, place, sms);
    }
    case 'account_credit':
    case 'transfer_out': {
      return planTransferish(input, place, sms);
    }
    case 'cancelled': {
      return planCancelled(input, place, sms);
    }
    default: {
      throw new TypeError('unsupported SMS type');
    }
  }
}
