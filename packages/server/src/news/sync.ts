/**
 * Telling Resend what Nett's consent record says (docs/email.md "The sync's contract", D-176,
 * D-188): one subscriber at a time, from what nett.news_claim_sync leased. The hourly job runs it for
 * every subscriber whose state Resend has not heard yet; a confirmation and a one-click unsubscribe
 * run it once at once for their subscriber, so neither waits an hour, and the job picks up what they
 * could not finish.
 *
 * The plan is @nett/core news.ts syncPlan. Nett does nothing (or pushes only changed properties) only
 * when it knows what Resend holds: the last report was a definite success at the current epoch, for
 * the address and contact it has now. Anything else is a full push by address:
 * - withdrawn: the contact for the address is unsubscribed (kept, so a Broadcast never reaches it;
 *   none there: nothing to do);
 * - subscribed: the contact for the address is read first, and so is every other contact Nett
 *   knows Resend surely held subscribed after the person's latest subscribe and Nett's own last
 *   unsubscribe (knownContacts). One of those found unsubscribed is the person's own act at Resend
 *   (its webhook lost): recorded as their withdrawal, and nothing is re-subscribed. Otherwise the
 *   address's contact is made or updated subscribed with the properties. An unsubscribe Nett cannot
 *   tell from its own (no sure confirmation since the person's latest subscribe) is undone: the
 *   person's latest choice in Nett stands (docs/email.md, the one gap);
 * - either way, every other contact Nett stored for the subscriber is deleted (contacts.ts), unless
 *   another subscriber holds it, and so is the contact for each old address an account changed away
 *   from while a push may have made one there, unless a live subscriber has that address.
 * What reaches Resend is contactFields: the address, known bank codes and setup steps. A push that
 * fails reports too: unless Resend surely did nothing, it may have landed, so what Resend holds is
 * unknown and the next push is a full push, claimed no sooner than 2 minutes after the lost answer
 * (settle_until), so a request Resend finishes late lands first.
 */
import { contactFields, contactProperties, syncPlan, unsubscribedByPerson } from '@nett/core/news.ts';
import { errorCode } from '../jobs/runner.ts';
import { followupRetryWaitMs } from '../jobs/followups.ts';
import { removeContact } from './contacts.ts';
import {
  claimNewsContacts,
  failNewsContact,
  finishNewsContact,
  newsAddressHeld,
  newsContactTombstoned,
  recordResendUnsubscribed,
} from './system.ts';
import type { NewsContactRow, NewsProperties } from './system.ts';
import { clockOf } from './deps.ts';
import type { NewsDeps } from './deps.ts';
import { ResendError, isResendStop, resendWaitMs } from './resend.ts';
import { emailHash } from './tokens.ts';

/** How long a confirmation or an unsubscribe waits on Resend before leaving it to the hourly job. */
export const SYNC_NOW_TIMEOUT_MS = 5000;
/** A push stopped mid-call is tried again after this, unless a change makes it due sooner. */
const STOPPED_WAIT_MS = 15 * 60_000;

export type SyncOutcome = 'synced' | 'stale' | 'gone' | 'failed' | 'stopped';

type SyncDeps = Pick<NewsDeps, 'sql' | 'resend' | 'onError'>;

/**
 * A push in progress: its clock and signal, how many calls that could change Resend it sent (none,
 * or one Resend refused, means it surely did nothing), a contact it learned (found or made), and
 * whether a subscribe answered (Resend surely held the contact subscribed after the claim), for its
 * report.
 */
interface Run {
  now: Date;
  signal: AbortSignal;
  progress: { changes: number; learned: { id: string; hash: string | null } | null; confirmed: boolean };
}

/** What Resend holds after a definite push: its contact for the address and what it was told. */
interface Held {
  contactId: string | null;
  contactEmailHash: string | null;
  syncedState: 'subscribed' | 'withdrawn';
  syncedProperties: NewsProperties | null;
  otherContacts: string[];
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

/** Whether Resend already holds these properties (raw codes, as nett.news_account_properties reads them). */
function sameProperties(now: NewsProperties, pushed: NewsProperties | null): boolean {
  return pushed !== null && sameList(now.banks, pushed.banks) && sameList(now.setup, pushed.setup);
}

/** Nothing Nett can reach at Resend for this subscriber: recorded as it is. */
function reached(row: NewsContactRow, contact: { id: string; hash: string | null } | null): Held {
  return {
    contactId: contact?.id ?? null,
    contactEmailHash: contact?.hash ?? null,
    syncedState: row.state,
    syncedProperties: null,
    otherContacts: [],
  };
}

/** The contacts for an account's old addresses that no live subscriber has now. */
async function oldAddressContacts(deps: SyncDeps, row: NewsContactRow, run: Run): Promise<string[]> {
  const found: string[] = [];
  for (const email of row.otherAddresses.filter((e) => e !== row.email)) {
    // oxlint-disable-next-line no-await-in-loop -- one address at a time
    if (await newsAddressHeld(deps.sql, email)) continue;
    // oxlint-disable-next-line no-await-in-loop -- see above
    const contact = await deps.resend.getContactByEmail(email, { signal: run.signal });
    if (contact !== 'absent') found.push(contact.id);
  }
  return found;
}

/**
 * Deletes every other contact the subscriber had at Resend (the stored ones, and the contacts for its
 * old addresses), none another subscriber holds.
 */
async function cleanUp(deps: SyncDeps, row: NewsContactRow, keep: string | null, run: Run): Promise<void> {
  const byAddress = await oldAddressContacts(deps, row, run);
  const others = [...new Set([row.resendContactId, ...row.otherContacts, ...byAddress])].filter(
    (id): id is string => id !== null && id !== keep,
  );
  for (const id of others) {
    run.progress.changes += 1;
    // oxlint-disable-next-line no-await-in-loop -- one contact at a time
    await removeContact(deps, id, { now: run.now, signal: run.signal, except: row.id });
  }
}

/** The contact a withdrawal reaches: the address's, else (no address left) the stored one. */
async function unsubscribeContact(
  deps: SyncDeps,
  row: NewsContactRow,
  run: Run,
): Promise<{ id: string; hash: string | null } | null> {
  const { signal } = run;
  if (row.email !== null) {
    run.progress.changes += 1;
    const found = await deps.resend.unsubscribeByEmail(row.email, { signal });
    return found === 'absent' ? null : { id: found.id, hash: await emailHash(row.email) };
  }
  // No address to reach it by (a footer row's goes once Resend holds it): the stored contact.
  if (row.resendContactId === null) return null;
  run.progress.changes += 1;
  const done = await deps.resend.updateContact(row.resendContactId, { unsubscribed: true }, { signal });
  return done === 'absent' ? null : { id: row.resendContactId, hash: row.contactEmailHash };
}

/** A withdrawn subscriber in full: the address's contact unsubscribed, every other one deleted. */
async function withdrawFully(deps: SyncDeps, row: NewsContactRow, run: Run): Promise<Held> {
  const found = await unsubscribeContact(deps, row, run);
  run.progress.learned = found ?? run.progress.learned;
  // A deleted account's contact for this address, being deleted: unsubscribed now, not kept.
  const kept = found !== null && (await newsContactTombstoned(deps.sql, found.id)) ? null : found;
  await cleanUp(deps, row, kept?.id ?? null, run);
  return { ...reached(row, kept), syncedState: 'withdrawn' };
}

/**
 * The contacts Nett knows Resend surely held subscribed after the person's latest subscribe and its
 * own last unsubscribe: the stored one (unsubscribedByPerson) and the checked ones (a contact a push
 * replaced, or the other record's in a merge, while known so). Found unsubscribed, one of them was
 * unsubscribed by the person at Resend: Nett never makes that change itself without first doubting.
 */
function knownContacts(row: NewsContactRow): Set<string> {
  const known = new Set(row.checkedContacts);
  if (row.resendContactId !== null && unsubscribedByPerson(row)) known.add(row.resendContactId);
  return known;
}

/** Whether a known contact other than `read` (already read) is unsubscribed at Resend. */
async function unsubscribedElsewhere(
  deps: SyncDeps,
  known: ReadonlySet<string>,
  read: string | null,
  run: Run,
): Promise<boolean> {
  for (const id of [...known].filter((k) => k !== read)) {
    // oxlint-disable-next-line no-await-in-loop -- one contact at a time, stopping at the first
    const found = await deps.resend.getContact(id, { signal: run.signal });
    if (found !== 'absent' && found.unsubscribed) return true;
  }
  return false;
}

/**
 * Before a subscribed subscriber is subscribed again: the contact for its address, read first, and
 * every other contact Nett knows (knownContacts). One of those unsubscribed means the person
 * unsubscribed at Resend after Nett last surely held them subscribed, and the webhook never came (or
 * was about a contact Nett no longer stored): recorded as their withdrawal (the epoch moves: this
 * push reports stale, and the next is the withdrawal's full push). A deleted account's contact
 * still at the address (tombstoned) is removed, so a new one is made.
 */
async function readFirst(
  deps: SyncDeps,
  row: NewsContactRow,
  email: string,
  run: Run,
): Promise<'withdrawn' | 'go'> {
  const { signal } = run;
  const known = knownContacts(row);
  const found = await deps.resend.getContactByEmail(email, { signal });
  const read = found === 'absent' ? null : found.id;
  if (found !== 'absent') {
    const tombstoned = await newsContactTombstoned(deps.sql, found.id);
    if (!tombstoned) run.progress.learned = { id: found.id, hash: await emailHash(email) };
    if (found.unsubscribed && known.has(found.id)) {
      await recordResendUnsubscribed(deps.sql, row.id, run.now);
      return 'withdrawn';
    }
    if (tombstoned) {
      run.progress.changes += 1;
      await deps.resend.deleteContact(found.id, { signal });
    }
  }
  if (await unsubscribedElsewhere(deps, known, read, run)) {
    await recordResendUnsubscribed(deps.sql, row.id, run.now);
    return 'withdrawn';
  }
  return 'go';
}

/** A subscribed footer row with no address left: its stored contact, by id, by the same rule. */
async function resubscribeStored(
  deps: SyncDeps,
  row: NewsContactRow,
  contactId: string,
  run: Run,
): Promise<Held> {
  const known = knownContacts(row);
  const found = await deps.resend.getContact(contactId, { signal: run.signal });
  const contact = { id: contactId, hash: row.contactEmailHash };
  const byPerson =
    (found !== 'absent' && found.unsubscribed && known.has(contactId)) ||
    (await unsubscribedElsewhere(deps, known, contactId, run));
  if (byPerson) {
    await recordResendUnsubscribed(deps.sql, row.id, run.now);
    return { ...reached(row, found === 'absent' ? null : contact), syncedState: 'withdrawn' };
  }
  if (found === 'absent') return reached(row, null);
  run.progress.changes += 1;
  const properties = contactProperties(row.properties.banks, row.properties.setup);
  const done = await deps.resend.updateContact(
    contactId,
    { unsubscribed: false, properties },
    { signal: run.signal },
  );
  if (done === 'absent') return reached(row, null);
  run.progress.confirmed = true;
  return { ...reached(row, contact), syncedProperties: row.properties, otherContacts: row.otherContacts };
}

/** A subscribed subscriber in full: the address's contact made or updated subscribed, others deleted. */
async function subscribeFully(deps: SyncDeps, row: NewsContactRow, run: Run): Promise<Held> {
  const { email } = row;
  if (email === null) {
    // A footer row whose address went once Resend held it: only its stored contact can be reached.
    return row.resendContactId === null
      ? reached(row, null)
      : resubscribeStored(deps, row, row.resendContactId, run);
  }
  if ((await readFirst(deps, row, email, run)) === 'withdrawn') {
    return { ...reached(row, run.progress.learned), syncedState: 'withdrawn' };
  }
  run.progress.changes += 1;
  const { banks, setup } = row.properties;
  const fields = contactFields({ email, subscribed: true, banks, setup });
  const { id } = await deps.resend.upsertContact(fields, { signal: run.signal });
  const contact = { id, hash: await emailHash(email) };
  run.progress.learned = contact;
  run.progress.confirmed = true;
  await cleanUp(deps, row, id, run);
  return { ...reached(row, contact), syncedProperties: row.properties };
}

/** Makes Resend hold what the row says, by the sync's plan. */
async function apply(deps: SyncDeps, row: NewsContactRow, run: Run): Promise<Held> {
  const hash = row.email === null ? null : await emailHash(row.email);
  const plan = syncPlan({
    settled: row.syncedState !== null && row.syncedState === row.state,
    sameAddress: hash === null || row.contactEmailHash === null || hash === row.contactEmailHash,
    noOtherContacts: row.otherContacts.length === 0 && row.otherAddresses.length === 0,
    subscribed: row.state === 'subscribed',
    hasContact: row.resendContactId !== null,
    propertiesChanged: !sameProperties(row.properties, row.syncedProperties),
  });
  const known: Held = {
    contactId: row.resendContactId,
    contactEmailHash: row.contactEmailHash,
    syncedState: row.state,
    syncedProperties: row.syncedProperties,
    otherContacts: [],
  };
  if (plan === 'none') return known;
  if (plan === 'properties' && row.resendContactId !== null) {
    // Only the properties: `unsubscribed` is not sent, so an unsubscribe made at Resend stands.
    run.progress.changes += 1;
    const properties = contactProperties(row.properties.banks, row.properties.setup);
    const done = await deps.resend.updateContact(row.resendContactId, { properties }, { signal: run.signal });
    if (done === 'updated') return { ...known, syncedProperties: row.properties };
  }
  return row.state === 'withdrawn' ? withdrawFully(deps, row, run) : subscribeFully(deps, row, run);
}

/** Whether a failed push surely changed nothing at Resend: no change sent, or the one sent refused. */
function definite(run: Run, error: unknown): boolean {
  if (run.progress.changes === 0) return true;
  return run.progress.changes === 1 && error instanceof ResendError && error.definite;
}

/**
 * Syncs one claimed subscriber: 'synced'; 'stale' when another push reported after this one was
 * claimed, or a deletion may have removed the contact it found (what Resend holds is unknown: due
 * again at once, for a full push); 'gone' when the subscriber went meanwhile (an account's new
 * contact is then queued for deletion by the database); 'failed' (due again after a backoff);
 * 'stopped' when `signal` ended the call. A failed or stopped push reports too, with any contact it
 * learned: unless Resend surely did nothing, it may have landed, so what Resend holds is unknown.
 */
export async function syncSubscriber(
  deps: SyncDeps,
  row: NewsContactRow,
  opts: { now: Date; signal: AbortSignal; currentTime?: () => Date },
): Promise<SyncOutcome> {
  const run: Run = { ...opts, progress: { changes: 0, learned: null, confirmed: false } };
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
      claimedEpoch: row.syncEpoch,
      now: run.now,
      definite: definite(run, held.error),
      claimedState: row.state,
      contactId: run.progress.learned?.id ?? null,
      contactEmailHash: run.progress.learned?.hash ?? null,
      ownerId: row.ownerId,
      address: row.email,
      confirmed: run.progress.confirmed,
      reportedAt: opts.currentTime?.() ?? opts.now,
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
    claimedEpoch: row.syncEpoch,
    claimedState: row.state,
    otherContacts: held.otherContacts,
    address: row.email,
    confirmed: run.progress.confirmed,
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
    return await syncSubscriber(deps, row, {
      now,
      signal: AbortSignal.timeout(SYNC_NOW_TIMEOUT_MS),
      currentTime: () => clockOf(deps),
    });
  } catch (error) {
    deps.onError?.('news sync', error);
    return 'failed';
  }
}
