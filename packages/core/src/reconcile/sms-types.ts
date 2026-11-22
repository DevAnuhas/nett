/** Inputs and the plan of one SMS (ARCHITECTURE.md §5.1). */
import type { Named } from '../questions/choices.ts';
import type { Currency, Minor, Money, ParsedSms, RatePpm } from '../types.ts';
import type {
  ClearingLine,
  PendingLine,
  PlaceInfo,
  PlanContext,
  PlannedQuestion,
  PlannedTxn,
} from './types.ts';

/** Parsed SMS that carry money or an event (OTPs and unrecognised texts never reach the planner). */
export type ActionableSms = Exclude<ParsedSms, { type: 'otp' } | { type: 'unrecognised' }>;

/** An open (estimated, pending, not void) card purchase: what a cancellation can void. */
export interface OpenAuth {
  transactionId: string;
  merchant: string | null;
  description: string;
  amount: Money;
  date: string;
  occurredAt: string | null;
}

export interface RecentPurchase {
  transactionId: string;
  placeId: string;
  merchant: string | null;
  amount: Money;
  occurredAt: string;
}

export interface RecentDecline {
  eventId: string;
  placeId: string | null;
  merchant: string | null;
  amount: Money;
  occurredAt: string;
}

export interface SmsPlanInput {
  parsed: ActionableSms;
  bankCode: string;
  bankName: string;
  receivedAt: string;
  timeZone: string;
  originalId: string;
  /** The place the SMS routes to; null when its identifier matches no place. */
  place: PlaceInfo | null;
  /** The bank's own statement places (route_account options). */
  routeCandidates: readonly Named[];
  /** Rate for a foreign-currency amount into the place currency (learned, else default); null if none. */
  fxRatePpm: RatePpm | null;
  /** Manual / agent / receipt estimates on Unassigned payment or this place (join before create). */
  joinCandidates: readonly PendingLine[];
  /** Pairable clearing lines from other own places (own transfers). */
  clearing: readonly ClearingLine[];
  /** Open purchases on the place in the last 7 days (cancellations). */
  openAuths: readonly OpenAuth[];
  /** Purchases that went through in the last 15 minutes (a decline links to its retry). */
  recentPurchases: readonly RecentPurchase[];
  /** Unlinked declines in the last 15 minutes (a purchase links its earlier declines). */
  recentDeclines: readonly RecentDecline[];
  context: PlanContext;
}

export interface SmsEventDraft {
  kind: 'declined' | 'cancelled';
  accountId: string | null;
  merchant: string | null;
  amountMinor: Minor | null;
  currency: Currency | null;
  occurredAt: string | null;
  resolution: 'none' | 'linked' | 'voided' | 'question';
  linkedTransactionId: string | null;
}

export type SmsPlan =
  | { kind: 'unrouted'; question: PlannedQuestion }
  | { kind: 'ignored'; reason: 'no_fx_rate' | 'zero_amount' }
  | { kind: 'create'; txn: PlannedTxn; linkDeclineEventIds: string[] }
  | {
      kind: 'join';
      transactionId: string;
      lineId: string;
      moveToPlace: boolean;
      merchant: string | null;
      occurredAt: string;
      original: Money | null;
      fxRatePpm: RatePpm | null;
      linkDeclineEventIds: string[];
    }
  | { kind: 'pair'; transactionId: string; lineId: string; resolveQuestionIds: string[] }
  | {
      kind: 'event';
      event: SmsEventDraft;
      voidTransactionId: string | null;
      question: PlannedQuestion | null;
    };
