/**
 * The news part of the system path (docs/email.md, D-188..D-191): the raw pool, calling the news
 * security-definer functions and nothing else, for the `news` and `jobs` functions, where nobody is
 * signed in. Kept beside system.ts, not in it, only because system.ts is at its size limit; the rule
 * is the same (ARCHITECTURE.md §7.1): no other news module touches the pool.
 *
 * Hashes, ids and Resend's contact ids; an address only where the database keeps it (a footer signup
 * until it is confirmed) or reads it from auth.users for the sync. Never logged.
 */
import type { Sql } from '../db.ts';
import { isUuid } from '../platform/validate.ts';

/** A send the daily cap counts. */
export type NewsSendKind = 'confirmations' | 'welcomes' | 'tips';

/** What a footer signup did (nett.news_begin_signup): @nett/core news.ts signupDecision. */
export type FooterSignupOutcome = 'send' | 'quiet' | 'ip_limited' | 'over_cap';

export async function beginFooterSignup(
  sql: Sql,
  signup: {
    email: string;
    emailHash: string;
    ipKey: string;
    tokenHash: string;
    consentVersion: string;
    now: Date;
    expiresAt: Date;
    cap: number;
    perAddress: number;
    perIp: number;
  },
): Promise<{ outcome: FooterSignupOutcome; pendingId: string | null }> {
  const s = signup;
  const [row] = await sql<{ outcome: FooterSignupOutcome; pending_id: string | null }[]>`
    select outcome, pending_id from nett.news_begin_signup(${s.email}, ${s.emailHash}, ${s.ipKey},
      ${s.tokenHash}, ${s.consentVersion}, ${s.now}, ${s.expiresAt}, ${s.cap}, ${s.perAddress}, ${s.perIp})`;
  if (row === undefined) throw new TypeError('beginFooterSignup: no answer');
  return { outcome: row.outcome, pendingId: row.pending_id };
}

/** Resend refused the confirmation, so it never went: the signup goes and its send is given back. */
export async function abandonFooterSignup(sql: Sql, pendingId: string, at: Date): Promise<void> {
  if (!isUuid(pendingId)) throw new RangeError('abandonFooterSignup: invalid id');
  await sql`select nett.news_abandon_signup(${pendingId}, true, ${at})`;
}

/** The confirmation's POST (nett.news_confirm): the outcome and the subscriber to sync. */
export async function confirmFooterSignup(
  sql: Sql,
  tokenHash: string,
  now: Date,
): Promise<{ outcome: 'confirmed' | 'expired'; subscriberId: string | null }> {
  const [row] = await sql<{ outcome: 'confirmed' | 'expired'; subscriber_id: string | null }[]>`
    select outcome, subscriber_id from nett.news_confirm(${tokenHash}, ${now})`;
  if (row === undefined) throw new TypeError('confirmFooterSignup: no answer');
  return { outcome: row.outcome, subscriberId: row.subscriber_id };
}

/** A withdrawal by the subscriber's own link: whether the state changed. */
export async function withdrawNewsSubscriber(sql: Sql, subscriberId: string, at: Date): Promise<boolean> {
  if (!isUuid(subscriberId)) throw new RangeError('withdrawNewsSubscriber: invalid id');
  const [row] = await sql<
    { changed: boolean }[]
  >`select nett.news_withdraw(${subscriberId}, ${at}) as changed`;
  return row?.changed === true;
}

/** Applies one verified Resend event once per delivery (nett.news_apply_event). */
export async function applyNewsEvent(
  sql: Sql,
  event: {
    deliveryId: string;
    kind: 'unsubscribed' | 'bounced' | 'soft_bounced' | 'complained';
    contactId: string | null;
    emails: readonly string[];
    at: Date;
  },
  now: Date,
): Promise<'applied' | 'duplicate'> {
  const [row] = await sql<{ outcome: 'applied' | 'duplicate' }[]>`
    select nett.news_apply_event(${event.deliveryId}, ${event.kind}, ${event.contactId},
      ${[...event.emails]}::text[], ${event.at}, ${now}) as outcome`;
  if (row === undefined) throw new TypeError('applyNewsEvent: no answer');
  return row.outcome;
}

/** An account's properties as nett.news_account_properties reads them: raw codes. */
export interface NewsProperties {
  banks: string[];
  setup: string[];
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

/** Properties from the database's jsonb, or null when there are none. */
function propertiesOf(value: unknown): NewsProperties | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  return { banks: strings(Reflect.get(value, 'banks')), setup: strings(Reflect.get(value, 'setup')) };
}

/** A subscriber the sync claimed (nett.news_claim_sync). */
export interface NewsContactRow {
  id: string;
  /** The account, or null for a footer address. */
  ownerId: string | null;
  state: 'subscribed' | 'withdrawn';
  /** The revision this sync tells Resend about (a bigint, as text). */
  revision: string;
  resendContactId: string | null;
  contactEmailHash: string | null;
  /** The address to make a contact with: the account's, or a footer address Resend does not hold yet. */
  email: string | null;
  attempts: number;
  /** The account's properties now (empty for a footer address). */
  properties: NewsProperties;
  /**
   * What Resend surely holds, from the last definite success at the current epoch (null: unknown,
   * so the push is a full push by address), and the properties it was told (null: none pushed).
   */
  syncedState: 'subscribed' | 'withdrawn' | null;
  syncedProperties: NewsProperties | null;
  /** The sync epoch when this was claimed (a bigint, as text): the push hands it back when it reports. */
  syncEpoch: string;
  /**
   * What tells a contact found unsubscribed at Resend apart (@nett/core unsubscribedByPerson): the
   * claim epoch of a push whose subscribe answered, and the epoch after the person's latest subscribe
   * or Nett's last withdrawal push (bigints, as text).
   */
  confirmedEpoch: string | null;
  doubtEpoch: string | null;
  /** The other contacts Nett stored for this subscriber, for a full push to clean up. */
  otherContacts: string[];
  /** An account's old addresses a push may have made a contact for: a full push cleans them too. */
  otherAddresses: string[];
  /**
   * Other contacts Resend surely held subscribed after the person's latest subscribe and Nett's own
   * last unsubscribe: one found unsubscribed is the person's own act at Resend.
   */
  checkedContacts: string[];
}

/** Claims up to `limit` subscribers whose state Resend has not heard (or just `only`), leased 15 minutes. */
export async function claimNewsContacts(
  sql: Sql,
  now: Date,
  limit: number,
  only: string | null,
): Promise<NewsContactRow[]> {
  if (only !== null && !isUuid(only)) throw new RangeError('claimNewsContacts: invalid id');
  const rows = await sql<
    {
      id: string;
      owner_id: string | null;
      state: 'subscribed' | 'withdrawn';
      revision: string;
      resend_contact_id: string | null;
      contact_email_hash: string | null;
      email: string | null;
      attempts: number;
      properties: unknown;
      synced_state: 'subscribed' | 'withdrawn' | null;
      synced_properties: unknown;
      sync_epoch: string;
      other_contacts: string[];
      other_addresses: string[];
      confirmed_epoch: string | null;
      doubt_epoch: string | null;
      checked_contacts: string[];
    }[]
  >`
    select id, owner_id, state, revision::text as revision, resend_contact_id, contact_email_hash, email,
           attempts, properties, synced_state, synced_properties, sync_epoch::text as sync_epoch,
           other_contacts, other_addresses, confirmed_epoch::text as confirmed_epoch, doubt_epoch::text as doubt_epoch,
           checked_contacts
    from nett.news_claim_sync(${now}, ${limit}, ${only})`;
  return rows.map((r) => ({
    id: r.id,
    ownerId: r.owner_id,
    state: r.state,
    revision: r.revision,
    resendContactId: r.resend_contact_id,
    contactEmailHash: r.contact_email_hash,
    email: r.email,
    attempts: r.attempts,
    properties: propertiesOf(r.properties) ?? { banks: [], setup: [] },
    syncedState: r.synced_state,
    syncedProperties: propertiesOf(r.synced_properties),
    syncEpoch: r.sync_epoch,
    otherContacts: r.other_contacts,
    otherAddresses: r.other_addresses,
    confirmedEpoch: r.confirmed_epoch,
    doubtEpoch: r.doubt_epoch,
    checkedContacts: r.checked_contacts,
  }));
}

/**
 * A push's definite success: Resend surely holds `syncedState` (and `syncedProperties`; null: none
 * pushed) for `revision`, with `contactId` the address's contact (null: none, hash of its address)
 * and `otherContacts` the other contacts it left. 'stale' when another push reported after this one
 * was claimed, or a deletion may have removed the contact it found (what Resend holds is unknown: due
 * again for a full push); 'gone_queued' when the account went meanwhile and its contact was queued
 * for deletion (D-191).
 */
export async function finishNewsContact(
  sql: Sql,
  sync: {
    id: string;
    revision: string;
    contactId: string | null;
    contactEmailHash: string | null;
    ownerId: string | null;
    now: Date;
    syncedState: 'subscribed' | 'withdrawn';
    syncedProperties: NewsProperties | null;
    /** The claim's syncEpoch: when another push reported since, this one is stale. */
    claimedEpoch: string;
    /** The state the row was claimed in: a withdrawal's push may have unsubscribed the contact. */
    claimedState: 'subscribed' | 'withdrawn';
    otherContacts: readonly string[];
    /** The address the push worked on: if the row went, whoever holds it now hears (D-191). */
    address: string | null;
    /** The push's subscribe answered: Resend surely held the contact subscribed after the claim. */
    confirmed: boolean;
  },
): Promise<'synced' | 'stale' | 'gone_queued' | 'gone'> {
  const s = sync;
  const properties = s.syncedProperties === null ? null : sql.json({ ...s.syncedProperties });
  const [row] = await sql<{ outcome: 'synced' | 'stale' | 'gone_queued' | 'gone' }[]>`
    select nett.news_finish_sync(${s.id}, ${s.revision}::bigint, ${s.contactId}, ${s.contactEmailHash},
      ${s.ownerId}, ${s.now}, ${s.syncedState}, ${properties}::jsonb, ${s.claimedEpoch}::bigint,
      ${s.claimedState}, ${[...s.otherContacts]}::text[], ${s.address}, ${s.confirmed}) as outcome`;
  if (row === undefined) throw new TypeError('finishNewsContact: no answer');
  return row.outcome;
}

/**
 * The hourly check of accounts' properties: up to `limit`, least recently checked first; a change
 * makes the row due for the sync. How many changed.
 */
export async function markNewsPropertyChanges(sql: Sql, now: Date, limit: number): Promise<number> {
  const [row] = await sql<{ changed: number }[]>`
    select nett.news_mark_property_changes(${now}, ${limit}) as changed`;
  return row?.changed ?? 0;
}

/** Resend holds the contact unsubscribed and Nett missed it: the withdrawal is recorded, as Resend's. */
export async function recordResendUnsubscribed(sql: Sql, id: string, at: Date): Promise<boolean> {
  const [row] = await sql<
    { changed: boolean }[]
  >`select nett.news_resend_unsubscribed(${id}, ${at}) as changed`;
  return row?.changed === true;
}

/**
 * The sync did not finish: Resend failed (`error`, counted) or the job's budget stopped it (`error`
 * null). Unless the failure was `definite` (Resend refused before the push changed anything), it may
 * have landed: what Resend holds is unknown and the next push is a full push by address. `contactId`:
 * a contact the push learned before it failed, stored so a deletion reaches it. Due again at
 * `nextAt`; when another push reported since the claim, at once.
 */
export async function failNewsContact(
  sql: Sql,
  failure: {
    id: string;
    nextAt: Date;
    error: string | null;
    claimedEpoch: string;
    now: Date;
    definite: boolean;
    claimedState: 'subscribed' | 'withdrawn';
    contactId: string | null;
    contactEmailHash: string | null;
    ownerId: string | null;
    /** The address the push worked on: whoever has it now hears, or a gone account's deletion. */
    address: string | null;
    confirmed: boolean;
    /** The clock when it reports, after every call it sent: a lost request settles 2 minutes on. */
    reportedAt: Date;
  },
): Promise<void> {
  const f = failure;
  await sql`select nett.news_fail_sync(${f.id}, ${f.nextAt}, ${f.error}, ${f.claimedEpoch}::bigint, ${f.now},
    ${f.definite}, ${f.claimedState}, ${f.contactId}, ${f.contactEmailHash}, ${f.ownerId}, ${f.address},
    ${f.confirmed}, ${f.reportedAt})`;
}

/** Reserves one send against the day's cap (UTC): whether it fits. */
export async function reserveNewsSend(sql: Sql, kind: NewsSendKind, at: Date, cap: number): Promise<boolean> {
  const [row] = await sql<{ ok: boolean }[]>`select nett.news_reserve_send(${kind}, ${at}, ${cap}) as ok`;
  return row?.ok === true;
}

/** Gives a reserved send back (Resend refused it, so it never counted). */
export async function releaseNewsSend(sql: Sql, kind: NewsSendKind, at: Date): Promise<void> {
  await sql`select nett.news_release_send(${kind}, ${at})`;
}

/** A welcome email the job claimed (nett.news_claim_welcome). */
export interface NewsWelcomeRow {
  id: string;
  /** The account's address; null when it has none. */
  email: string | null;
  attempts: number;
  /** When it was first due: retries never move it, so a welcome that keeps failing is given up. */
  dueSince: Date;
  /** A footer subscriber (no account, no bank picks). */
  footer: boolean;
}

export async function claimNewsWelcomes(sql: Sql, now: Date, limit: number): Promise<NewsWelcomeRow[]> {
  const rows = await sql<
    { id: string; email: string | null; attempts: number; due_since: Date; footer: boolean }[]
  >`select id, email, attempts, due_since, footer from nett.news_claim_welcome(${now}, ${limit})`;
  return rows.map((r) => ({
    id: r.id,
    email: r.email,
    attempts: r.attempts,
    dueSince: r.due_since,
    footer: r.footer,
  }));
}

/** Whether a claimed welcome is still to be sent (still subscribed, not sent, still due). */
export async function newsWelcomeStillDue(sql: Sql, id: string): Promise<boolean> {
  const [row] = await sql<{ due: boolean }[]>`select nett.news_welcome_still_due(${id}) as due`;
  return row?.due === true;
}

/** Whether a subscriber other than `except` holds this Resend contact now (a deletion then leaves it). */
export async function newsContactHeld(sql: Sql, contactId: string, except: string | null): Promise<boolean> {
  const [row] = await sql<
    { held: boolean }[]
  >`select nett.news_contact_held(${contactId}, ${except}) as held`;
  return row?.held === true;
}

/** Whether a live subscriber has this address now (a deletion by address then leaves its contact). */
export async function newsAddressHeld(sql: Sql, email: string): Promise<boolean> {
  const [row] = await sql<{ held: boolean }[]>`select nett.news_address_held(${email}) as held`;
  return row?.held === true;
}

/** Whether a deletion may have removed this contact at Resend: a push does not settle on it. */
export async function newsContactTombstoned(sql: Sql, contactId: string): Promise<boolean> {
  const [row] = await sql<{ gone: boolean }[]>`select nett.news_contact_tombstoned(${contactId}) as gone`;
  return row?.gone === true;
}

/**
 * A deletion is about to remove this contact at Resend: written first (D-191). `subscriber`: the
 * subscriber whose own push removes it, so a late webhook for it still reaches them (null: an account
 * deletion's follow-up).
 */
export async function tombstoneNewsContact(
  sql: Sql,
  contactId: string,
  opts: { now: Date; subscriber: string | null },
): Promise<void> {
  await sql`select nett.news_tombstone_contact(${contactId}, ${opts.now}, ${opts.subscriber}::uuid)`;
}

/**
 * A deletion removed this contact at Resend (or tried: it may land late): every subscriber but
 * `except` that stored it since is left unknown and due, so its next push makes a new one.
 */
export async function newsContactDeleted(
  sql: Sql,
  contactId: string,
  opts: { now: Date; except: string | null },
): Promise<number> {
  const [row] = await sql<{ n: number }[]>`
    select nett.news_contact_deleted(${contactId}, ${opts.now}, ${opts.except}) as n`;
  return row?.n ?? 0;
}

/** The welcome went (`sent`) or is given up: never due again. */
export async function finishNewsWelcome(sql: Sql, id: string, sent: boolean, at: Date): Promise<void> {
  await sql`select nett.news_finish_welcome(${id}, ${sent}, ${at})`;
}

/** The welcome waits until `nextAt`; with `failed`, a failed try is counted. */
export async function deferNewsWelcome(sql: Sql, id: string, nextAt: Date, failed: boolean): Promise<void> {
  await sql`select nett.news_defer_welcome(${id}, ${nextAt}, ${failed})`;
}

/** Deletes expired signups, old webhook ids and counters: how many signups went. */
export async function pruneNews(sql: Sql, now: Date): Promise<number> {
  const [row] = await sql<{ pruned: number }[]>`select nett.news_prune(${now}) as pruned`;
  return row?.pruned ?? 0;
}
