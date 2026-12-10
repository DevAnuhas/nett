/**
 * News's contract (docs/email.md "Senders on nettsavings.com", D-176, D-188..D-191): what the
 * person's own consent use-cases take and answer, what the `news` function's public calls answer,
 * and a Resend webhook event as the adapter reads it. Types only.
 */
import type { ConsentState, FooterAnswer } from '@nett/core/news.ts';

export type { FooterAnswer } from '@nett/core/news.ts';

/** Where a signed-in person gives or withdraws consent. */
export type NewsConsentSource = 'onboarding' | 'settings';

/**
 * `news.recordConsent(ctx, input)`: onboarding's save (the box, ticked by default:
 * NEWS_OPT_IN_DEFAULT) and the Settings switch. Open whatever the subscription (`news.consent`
 * is always open, D-173).
 */
export interface RecordConsentInput {
  optIn: boolean;
  source: NewsConsentSource;
  /** The version of the exact wording shown; required to opt in. */
  consentVersion: string | null;
}

/**
 * What recordConsent did: `recorded` (a consent row was written), `unchanged` (it already was so),
 * `email_unconfirmed` (an opt-in for an address Auth has not confirmed: nothing written), `demo`
 * (an opt-in from the demo workspace: nothing written). A withdrawal is always recorded.
 */
export type RecordConsentOutcome = 'recorded' | 'unchanged' | 'email_unconfirmed' | 'demo';

/** The person's news consent as Settings shows it. */
export interface NewsConsentView {
  subscribed: boolean;
  /** Where the latest choice was made; null when there is none. */
  source: 'footer' | 'onboarding' | 'settings' | 'unsubscribe_link' | 'resend' | null;
  /** The wording's version of the latest choice, when it named one. */
  consentVersion: string | null;
  /** When the latest choice was made (ISO 8601, UTC); null when there is none. */
  at: string | null;
}

export interface RecordConsentResult {
  outcome: RecordConsentOutcome;
  consent: NewsConsentView;
}

/** The footer signup's JSON answers (202 sent, 429 try_tomorrow, 400 invalid, 503 unavailable). */
export type SubscribeAnswer = FooterAnswer;

/** The confirmation's answers (200 confirmed, 410 expired, 503 unavailable). */
export type ConfirmAnswer = 'confirmed' | 'expired' | 'unavailable';

/** The one-click unsubscribe's answers (200 unsubscribed, 400 invalid, 503 unavailable). */
export type UnsubscribeAnswer = 'unsubscribed' | 'invalid' | 'unavailable';

/** What a Resend event means for the record (D-190); every other event is `ignored`. */
export type ResendEventKind = 'unsubscribed' | 'bounced' | 'soft_bounced' | 'complained' | 'ignored';

/** A verified Resend webhook event, as the adapter read it: never stored, only compared. */
export interface ResendEvent {
  /** The Svix delivery id: once per delivery. */
  deliveryId: string;
  kind: ResendEventKind;
  /** The contact an `unsubscribed` event names. */
  contactId: string | null;
  /** The recipients a bounce or complaint names, normalized, at most 50. */
  emails: string[];
  /** When Resend says it happened: a later choice is never undone by it. */
  at: Date;
}

/** The webhook's answers: 200 for each (the event is done with), 401 for a bad signature. */
export type ResendWebhookOutcome = 'applied' | 'duplicate' | 'ignored';

/** A subscriber's state, re-exported for adapters. */
export type NewsConsentState = ConsentState;
