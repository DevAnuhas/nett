/**
 * Telling Resend what Nett's consent record says (docs/email.md "Sync to Resend", D-176, D-188):
 * one subscriber at a time, from what nett.news_claim_sync leased. The hourly job runs it for every
 * subscriber whose state Resend has not heard yet; a confirmation and a one-click unsubscribe run it
 * once at once for their subscriber, so neither waits an hour, and the job picks up what they could
 * not finish.
 *
 * What reaches Resend is @nett/core news.ts contactFields: the address, known bank codes and setup
 * steps. Only what changed since the last push is sent, and `unsubscribed` only when Nett's own
 * state changed, so an unsubscribe made at Resend is never undone by a routine sync. A withdrawn
 * subscriber's contact is kept and unsubscribed (so a Broadcast never reaches it); deleting it
 * happens only when the account is deleted (D-191).
 */
import { contactAction, contactFields, contactProperties } from '@nett/core/news.ts';
import { errorCode } from '../jobs/runner.ts';
import { followupRetryWaitMs } from '../jobs/followups.ts';
import { claimNewsContacts, failNewsContact, finishNewsContact, recordResendUnsubscribed } from './system.ts';
import type { NewsContactRow, NewsProperties } from './system.ts';
import { clockOf } from './deps.ts';
import type { NewsDeps } from './deps.ts';
import { isResendStop, resendWaitMs } from './resend.ts';
import { emailHash } from './tokens.ts';

/** How long a confirmation or an unsubscribe waits on Resend before leaving it to the hourly job. */
export const SYNC_NOW_TIMEOUT_MS = 5000;
/** A push stopped mid-call (it may still land) is due again once its lease would have ended. */
const STOPPED_WAIT_MS = 15 * 60_000;

export type SyncOutcome = 'synced' | 'stale' | 'gone' | 'failed' | 'stopped';

type SyncDeps = Pick<NewsDeps, 'sql' | 'resend' | 'onError'>;

/**
 * What Resend holds after the sync: the contact's id and the hash of its address, and what it was
 * told (the state, and the raw properties; null: none pushed).
 */
interface Held {
  contactId: string | null;
  contactEmailHash: string | null;
  syncedState: 'subscribed' | 'withdrawn';
  syncedProperties: NewsProperties | null;
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

/** Whether Resend already holds these properties (raw codes, as nett.news_account_properties reads them). */
function sameProperties(now: NewsProperties, pushed: NewsProperties | null): boolean {
  return pushed !== null && sameList(now.banks, pushed.banks) && sameList(now.setup, pushed.setup);
}

/** A value @nett/core's plan says is there: its absence is a bug in this module, not in the data. */
function present<T>(value: T | null, what: string): T {
  if (value === null) throw new TypeError(`news sync: the plan needs the ${what}`);
  return value;
}

/**
 * The contact for `email`, made or found at Resend (one per address), holding the properties:
 * subscribed, or unsubscribed when the person withdrew.
 */
async function create(
  deps: SyncDeps,
  row: NewsContactRow,
  email: string,
  opts: { subscribed: boolean; signal: AbortSignal },
): Promise<Held> {
  const { banks, setup } = row.properties;
  const fields = contactFields({ email, subscribed: opts.subscribed, banks, setup });
  const { id } = await deps.resend.upsertContact(fields, { signal: opts.signal });
  return {
    contactId: id,
    contactEmailHash: await emailHash(email),
    syncedState: opts.subscribed ? 'subscribed' : 'withdrawn',
    syncedProperties: row.properties,
  };
}

/**
 * The account's address changed: the contact for the new address replaces the old one, which is
 * deleted. Unless Nett's own state changed since the last push, the old contact is read first:
 * unsubscribed there means the person unsubscribed at Resend and Nett missed it, so the withdrawal
 * is recorded and the contact for the new address is made, or kept, unsubscribed: a routine sync
 * never re-subscribes anyone, and a footer subscription merged into the account (whose contact is
 * the new address's) is not left subscribed alone.
 */
async function replace(
  deps: SyncDeps,
  row: NewsContactRow,
  run: { now: Date; signal: AbortSignal; stateChanged: boolean },
): Promise<Held> {
  const contactId = present(row.resendContactId, 'contact');
  const { signal } = run;
  const old = run.stateChanged ? 'absent' : await deps.resend.getContact(contactId, { signal });
  const unsubscribedThere = old !== 'absent' && old.unsubscribed;
  if (unsubscribedThere) await recordResendUnsubscribed(deps.sql, row.id, run.now);
  const made = await create(deps, row, present(row.email, 'address'), {
    subscribed: !unsubscribedThere,
    signal,
  });
  if (made.contactId !== contactId) await deps.resend.deleteContact(contactId, { signal });
  return made;
}

/**
 * Makes Resend hold what the row says, by @nett/core's plan: only what changed since the last push
 * is sent, and `unsubscribed` only when Nett's own state changed.
 */
async function apply(
  deps: SyncDeps,
  row: NewsContactRow,
  run: { now: Date; signal: AbortSignal },
): Promise<Held> {
  const hash = row.email === null ? null : await emailHash(row.email);
  const stateChanged = row.syncedState !== row.state;
  const action = contactAction({
    subscribed: row.state === 'subscribed',
    hasContact: row.resendContactId !== null,
    addressChanged:
      row.ownerId !== null && hash !== null && row.contactEmailHash !== null && hash !== row.contactEmailHash,
    hasAddress: row.email !== null,
    stateChanged,
    propertiesChanged: !sameProperties(row.properties, row.syncedProperties),
  });
  const kept: Held = {
    contactId: row.resendContactId,
    contactEmailHash: row.contactEmailHash,
    syncedState: row.state,
    syncedProperties: row.syncedProperties,
  };
  const gone: Held = {
    contactId: null,
    contactEmailHash: null,
    syncedState: row.state,
    syncedProperties: null,
  };
  const { signal } = run;
  if (action === 'none') return kept;
  if (action === 'create') {
    return create(deps, row, present(row.email, 'address'), { subscribed: true, signal });
  }
  if (action === 'replace') return replace(deps, row, { ...run, stateChanged });
  const contactId = present(row.resendContactId, 'contact');
  if (action === 'unsubscribe') {
    const done = await deps.resend.updateContact(contactId, { unsubscribed: true }, { signal });
    return done === 'absent' ? gone : kept;
  }
  const properties = contactProperties(row.properties.banks, row.properties.setup);
  const change = stateChanged ? { unsubscribed: false, properties } : { properties };
  const done = await deps.resend.updateContact(contactId, change, { signal });
  if (done === 'updated') {
    return { ...kept, contactEmailHash: row.contactEmailHash ?? hash, syncedProperties: row.properties };
  }
  // Deleted in Resend's dashboard while Nett's record says subscribed: made again, when there is an
  // address to make it with (a footer address is dropped once Resend holds it).
  return row.email === null ? gone : create(deps, row, row.email, { subscribed: true, signal });
}

/**
 * Syncs one claimed subscriber: 'synced'; 'stale' when another push finished after this one was
 * claimed (what Resend holds is unknown: due again at once, for a full push); 'gone' when the
 * subscriber went meanwhile (an account's new contact is then queued for deletion by the database);
 * 'failed' (due again after a backoff); 'stopped' when `signal` ended the call. A failed or stopped
 * push may still have landed, so it reports too: after another push's finish it is stale as well.
 */
export async function syncSubscriber(
  deps: SyncDeps,
  row: NewsContactRow,
  run: { now: Date; signal: AbortSignal },
): Promise<SyncOutcome> {
  const held = await apply(deps, row, run).catch((error: unknown) => ({ error }));
  if ('error' in held) {
    const stopped = isResendStop(held.error);
    if (!stopped) deps.onError?.('news sync', held.error);
    const waitMs = stopped
      ? STOPPED_WAIT_MS
      : followupRetryWaitMs(row.attempts + 1, resendWaitMs(held.error) ?? 0);
    await failNewsContact(deps.sql, {
      id: row.id,
      nextAt: new Date(run.now.getTime() + waitMs),
      error: stopped ? null : errorCode(held.error),
      claimedSynced: row.syncedRevision,
      now: run.now,
    });
    return stopped ? 'stopped' : 'failed';
  }
  const finished = await finishNewsContact(deps.sql, {
    id: row.id,
    revision: row.revision,
    contactId: held.contactId,
    contactEmailHash: held.contactEmailHash,
    ownerId: row.ownerId,
    now: run.now,
    syncedState: held.syncedState,
    syncedProperties: held.syncedProperties,
    claimedSynced: row.syncedRevision,
  });
  if (finished === 'synced' || finished === 'stale') return finished;
  return 'gone';
}

/**
 * Syncs one subscriber now, best effort (after a confirmation or an unsubscribe): anything that
 * fails is left to the hourly job, never to the person waiting.
 */
export async function syncNow(deps: NewsDeps, subscriberId: string): Promise<SyncOutcome | 'not_due'> {
  try {
    const now = clockOf(deps);
    const [row] = await claimNewsContacts(deps.sql, now, 1, subscriberId);
    if (row === undefined) return 'not_due';
    return await syncSubscriber(deps, row, { now, signal: AbortSignal.timeout(SYNC_NOW_TIMEOUT_MS) });
  } catch (error) {
    deps.onError?.('news sync', error);
    return 'failed';
  }
}
