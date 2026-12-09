/**
 * Billing's contract (docs/billing.md §4-6): the subscription view every surface shows, the calls
 * the access check knows, and what the webhook use-case takes and answers. Types only.
 */
import type { AccessState, BillingEnvironment, BillingStore } from '@nett/core/billing.ts';

/**
 * The subscription as a client sees it: the same shape for the web (`billing.getAccess`), the
 * iPhone app (`GET /v1/subscription`, `POST /v1/subscription/refresh`) and later Android. Never a
 * price, a trial length or a currency.
 */
export interface SubscriptionView {
  state: AccessState;
  hasAccess: boolean;
  /** When access ends, grace included (ISO 8601, UTC); null for none, demo, or no end. */
  expiresAt: string | null;
  /** Null without a subscription and in the demo. */
  willRenew: boolean | null;
  store: BillingStore | null;
  environment: BillingEnvironment | null;
}

/**
 * What stays open whatever the subscription's state (billing.md §4, D-173): reading the profile and
 * the subscription; refresh; the news switch (withdrawing consent is never paywalled); onboarding's
 * save (the account is saved before the paywall, D-172); sending Apple's sign-in code (so deletion
 * can revoke Apple); profile and Track from; devices, the Shortcut's setup and push tokens (capture
 * keeps working); export; sign out; deleting the account.
 */
export type AlwaysOpenCall =
  | 'profile.read'
  | 'subscription.read'
  | 'subscription.refresh'
  | 'news.consent'
  | 'onboarding.save'
  | 'auth.apple_code'
  | 'profile.update'
  | 'devices'
  | 'shortcut.setup'
  | 'push_tokens'
  | 'export'
  | 'sign_out'
  | 'account.delete';

/** A call a surface asks `billing.requireAccess` about: an always-open one, or anything else in Nett. */
export type AccessCall = AlwaysOpenCall | 'workspace';

/** A webhook event as the HTTP adapter parsed it (billing.md §5 step 2): only what Nett reads. */
export interface WebhookEvent {
  /** RevenueCat's event id: the once-per-event key. */
  eventId: string;
  /** RevenueCat's event type (`RENEWAL`, `TRANSFER`, `TEST`, …), or `UNKNOWN` for a shape Nett can't keep. */
  type: string;
  environment: 'production' | 'sandbox' | 'unknown';
  /**
   * The app user ids the event names, lowercase UUIDs only, each once, at most 20: `app_user_id`,
   * `original_app_user_id`, `aliases`, and both sides of a `TRANSFER`.
   */
  appUserIds: string[];
}

/**
 * What the webhook did (billing.md §5), each answered as a status word:
 * applied, ignored, duplicate and test are 200; busy (another delivery is on it) and unavailable
 * (RevenueCat could not be read) are 503, so RevenueCat retries.
 */
export type WebhookOutcome = 'applied' | 'ignored' | 'duplicate' | 'test' | 'busy' | 'unavailable';
