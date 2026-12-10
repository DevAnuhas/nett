/**
 * News rules (docs/email.md "Senders on nettsavings.com", D-158, D-176, D-188..D-191). Pure: what an
 * address is, what a token and a consent version look like, the daily cap, which consent wins,
 * what the website's footer answers, and what reaches Resend. The database mirrors two of them
 * (nett.news_change_applies, nett.news_begin_signup), and a DB test holds each pair together.
 */
import { institutionByCode } from './institutions.ts';

/** RFC 5321's limit on a path, which every address Resend sends to keeps. */
export const EMAIL_MAX_LENGTH = 254;
const LOCAL_MAX_LENGTH = 64;
const LABEL_MAX_LENGTH = 63;

/** Sends the `news` function makes a day (UTC), sign-in mail's 60 left of Resend's free 100. */
export const NEWS_DAILY_CAP_DEFAULT = 40;
/** A cap above this is a typo, not a plan (Resend's paid plans count monthly). */
const NEWS_DAILY_CAP_MAX = 1_000_000;

/** Footer signups a person's address may start in an hour: the rest get the same answer, no email. */
export const NEWS_SIGNUPS_PER_ADDRESS_HOUR = 3;
/** Footer signups one IP may start in an hour (shared mobile IPs are common in Sri Lanka). */
export const NEWS_SIGNUPS_PER_IP_HOUR = 10;

/** How long a confirmation link works. */
export const NEWS_TOKEN_TTL_MS = 7 * 24 * 3_600_000;

export const CONSENT_STATES = ['subscribed', 'withdrawn'] as const;
export type ConsentState = (typeof CONSENT_STATES)[number];

/**
 * The setup progress Resend may hold, in this order: the onboarding picture saved, a bank SMS
 * arrived, a statement reconciled, a push target registered. Codes only.
 * TODO(owner): align with the onboarding checklist (docs/onboarding.md §6) when it is built, so one
 * list says what "set up" means.
 */
export const SETUP_STEPS = ['picture', 'sms', 'statement', 'notifications'] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

const LOCAL_ATOM = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+$/u;
const DOMAIN_LABEL = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u;
const TOP_LABEL = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/u;

function isLocalPart(local: string): boolean {
  return (
    local.length > 0 &&
    local.length <= LOCAL_MAX_LENGTH &&
    local.split('.').every((atom) => LOCAL_ATOM.test(atom))
  );
}

function isDomain(domain: string): boolean {
  const labels = domain.split('.');
  const top = labels.at(-1) ?? '';
  return (
    labels.length >= 2 &&
    labels.every((label) => label.length <= LABEL_MAX_LENGTH && DOMAIN_LABEL.test(label)) &&
    TOP_LABEL.test(top)
  );
}

/**
 * One address Resend can send to, trimmed and lowercased, or null: plain ASCII `local@domain`, the
 * local part dot-separated atoms (no quotes, comments or IP literals), the domain at least two
 * labels with a real top-level one, 254 characters at most. Lowercase because Resend and Supabase
 * Auth treat addresses so, and the database matches them by their lowercase hash.
 */
export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const email = raw.trim().toLowerCase();
  if (email.length < 3 || email.length > EMAIL_MAX_LENGTH) return null;
  const at = email.indexOf('@');
  if (at === -1 || at !== email.lastIndexOf('@')) return null;
  return isLocalPart(email.slice(0, at)) && isDomain(email.slice(at + 1)) ? email : null;
}

const NEWS_TOKEN = /^[A-Za-z0-9_-]{43}$/u;

/** A confirmation token's shape: 32 random bytes as unpadded URL-safe base64. */
export function isNewsToken(value: unknown): value is string {
  return typeof value === 'string' && NEWS_TOKEN.test(value);
}

const CONSENT_VERSION = /^[a-z0-9][a-z0-9._-]{0,31}$/u;

/** The version of the exact wording a person agreed to, as the website and the apps name it. */
export function isConsentVersion(value: unknown): value is string {
  return typeof value === 'string' && CONSENT_VERSION.test(value);
}

/**
 * NEWS_DAILY_CAP: a whole number from 0 (sends nothing) up. Unset is the default; anything else
 * reads as the default with `valid: false`, for one warning at cold start.
 */
export function parseDailyCap(raw: string | null): { cap: number; valid: boolean } {
  if (raw === null || raw.trim() === '') return { cap: NEWS_DAILY_CAP_DEFAULT, valid: true };
  const text = raw.trim();
  const cap = Number(text);
  if (!/^\d+$/u.test(text) || !Number.isSafeInteger(cap) || cap > NEWS_DAILY_CAP_MAX) {
    return { cap: NEWS_DAILY_CAP_DEFAULT, valid: false };
  }
  return { cap, valid: true };
}

/** Whether one more send fits today (nett.news_reserve_send counts it atomically). */
export function withinDailyCap(sentToday: number, cap: number): boolean {
  return sentToday < cap;
}

/**
 * Whether a change to a subscriber's consent applies (nett.news_change_applies): there is something
 * to change, and nothing newer was said. A late event (Resend's webhook, out of order) never undoes
 * a newer choice; at the same instant a withdrawal wins. With no record, only a subscribe applies.
 */
export function consentChangeApplies(
  current: { state: ConsentState; at: Date } | null,
  change: { state: ConsentState; at: Date },
): boolean {
  if (current === null) return change.state === 'subscribed';
  if (change.state === current.state) return false;
  const delta = change.at.getTime() - current.at.getTime();
  if (delta < 0) return false;
  return delta > 0 || change.state === 'withdrawn';
}

/**
 * What a footer signup does (nett.news_begin_signup), in this order: an IP over its hourly limit is
 * refused; an address over its hourly limit gets no email but the same answer as a send; past the
 * day's cap, nobody gets one; otherwise one confirmation is sent.
 */
export type SignupDecision = 'send' | 'quiet' | 'ip_limited' | 'over_cap';

export function signupDecision(
  counts: { ipLastHour: number; addressLastHour: number; sentToday: number },
  limits: { perIp: number; perAddress: number; cap: number },
): SignupDecision {
  if (counts.ipLastHour >= limits.perIp) return 'ip_limited';
  if (counts.addressLastHour >= limits.perAddress) return 'quiet';
  if (!withinDailyCap(counts.sentToday, limits.cap)) return 'over_cap';
  return 'send';
}

/** What the footer tells the person (docs/email.md: 202 sent, 429 try_tomorrow, 400 invalid). */
export type FooterAnswer = 'sent' | 'try_tomorrow' | 'invalid' | 'unavailable';

const FOOTER_ANSWERS: Readonly<Record<SignupDecision | 'invalid' | 'unavailable', FooterAnswer>> = {
  send: 'sent',
  quiet: 'sent',
  ip_limited: 'try_tomorrow',
  over_cap: 'try_tomorrow',
  invalid: 'invalid',
  unavailable: 'unavailable',
};

/**
 * The footer's answer. Whether the address is new, already subscribed, withdrawn or an account's is
 * not an input: every address that gets this far is treated alike (a pending signup and one
 * confirmation email), so the answer cannot tell anyone which addresses Nett knows.
 */
export function footerAnswer(outcome: SignupDecision | 'invalid' | 'unavailable'): FooterAnswer {
  return FOOTER_ANSWERS[outcome];
}

/** The contact as Resend holds it: never an amount, a salary, a payday, a balance or ledger data. */
export interface ContactFields {
  email: string;
  /** Resend's global unsubscribe: true stops every Broadcast. */
  unsubscribed: boolean;
  /** Comma-separated codes, sorted (`boc,sampath`); empty for a footer address. */
  properties: { banks: string; setup: string };
}

/**
 * The properties Resend may hold for a contact: the codes of the banks and wallets the person has
 * (only codes Nett's catalog knows, each once, sorted) and the setup steps done (only SETUP_STEPS,
 * in their order). Codes only, comma-separated; empty for a footer address.
 */
export function contactProperties(
  banks: readonly string[],
  setup: readonly string[],
): ContactFields['properties'] {
  const known = [...new Set(banks.filter((code) => institutionByCode(code)?.code === code))].toSorted();
  const done = new Set(setup);
  return { banks: known.join(','), setup: SETUP_STEPS.filter((step) => done.has(step)).join(',') };
}

/**
 * What reaches Resend for a subscriber (docs/email.md, D-176): the address, whether they are
 * subscribed, and contactProperties. The input takes nothing else, so nothing else can leak.
 */
export function contactFields(input: {
  email: string;
  subscribed: boolean;
  banks: readonly string[];
  setup: readonly string[];
}): ContactFields {
  return {
    email: input.email,
    unsubscribed: !input.subscribed,
    properties: contactProperties(input.banks, input.setup),
  };
}

/**
 * Whether a contact a full push finds unsubscribed at Resend is the person's own act there, whose
 * webhook never came (docs/email.md "The sync's contract"): a push claimed at or after `doubtEpoch`
 * (the epoch after their latest subscribe in Nett, or after a push of a withdrawal reported, so after
 * any unsubscribe Nett sent had landed) had its subscribe answer (`confirmedEpoch`, that push's claim
 * epoch). Then Resend surely held them subscribed after both, the unsubscribe is theirs, recorded as
 * their withdrawal and never undone. Otherwise it may be Nett's own, or older than their latest
 * subscribe, and the push re-subscribes them. Epochs are bigints, as text.
 */
export function unsubscribedByPerson(epochs: {
  confirmedEpoch: string | null;
  doubtEpoch: string | null;
}): boolean {
  const { confirmedEpoch, doubtEpoch } = epochs;
  if (confirmedEpoch === null) return false;
  return doubtEpoch === null || BigInt(confirmedEpoch) >= BigInt(doubtEpoch);
}

/**
 * What a push of one subscriber does (docs/email.md "The sync's contract"): nothing, the changed
 * properties only, or a full push of Nett's state by address.
 */
export type SyncPlan = 'none' | 'properties' | 'full';

/**
 * The sync's plan. Nett plans nothing (or only changed properties) for a subscriber only when it
 * knows what Resend holds: its last report was a definite success at the current epoch
 * (`settled`), for the address it has now and the contact it stores, with no other contact left to
 * clean up, and a subscribed one has its contact. Anything else is unknown, and an unknown
 * subscriber gets a full push by address. A push of properties never sends `unsubscribed`, so an
 * unsubscribe made at Resend stands.
 */
export function syncPlan(input: {
  settled: boolean;
  /** The stored contact was made for the address the subscriber has now. */
  sameAddress: boolean;
  /** No other contact Nett stored for the subscriber is left to clean up. */
  noOtherContacts: boolean;
  subscribed: boolean;
  hasContact: boolean;
  propertiesChanged: boolean;
}): SyncPlan {
  const known =
    input.settled && input.sameAddress && input.noOtherContacts && (!input.subscribed || input.hasContact);
  if (!known) return 'full';
  return input.subscribed && input.propertiesChanged ? 'properties' : 'none';
}
