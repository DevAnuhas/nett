/**
 * Telling Resend what Nett's consent record says (docs/email.md "Sync to Resend", D-176, D-188):
 * one subscriber at a time, from what nett.news_claim_sync leased. The hourly job runs it for every
 * subscriber whose state Resend has not heard yet; a confirmation and a one-click unsubscribe run it
 * once at once for their subscriber, so neither waits an hour, and the job picks up what they could
 * not finish.
 *
 * What reaches Resend is @nett/core news.ts contactFields: the address, known bank codes and setup
 * steps. A withdrawn subscriber's contact is kept and unsubscribed (so a Broadcast never reaches it);
 * deleting it happens only when the account is deleted (D-191).
 */
import { contactAction, contactFields, contactProperties } from '@nett/core/news.ts';
import { errorCode } from '../jobs/runner.ts';
import { backoffMs } from '../jobs/followups.ts';
import { claimNewsContacts, failNewsContact, finishNewsContact } from './system.ts';
import type { NewsContactRow } from './system.ts';
import { clockOf } from './deps.ts';
import type { NewsDeps } from './deps.ts';
import { isResendStop, resendWaitMs } from './resend.ts';
import { emailHash } from './tokens.ts';

/** How long a confirmation or an unsubscribe waits on Resend before leaving it to the hourly job. */
export const SYNC_NOW_TIMEOUT_MS = 5000;

export type SyncOutcome = 'synced' | 'stale' | 'gone' | 'failed' | 'stopped';

type SyncDeps = Pick<NewsDeps, 'sql' | 'resend' | 'onError'>;

/** The contact Resend holds after the change: its id and the hash of its address. */
interface Held {
  contactId: string | null;
  contactEmailHash: string | null;
}

const NONE: Held = { contactId: null, contactEmailHash: null };

async function create(
  deps: SyncDeps,
  row: NewsContactRow,
  email: string,
  signal: AbortSignal,
): Promise<Held> {
  const fields = contactFields({ email, subscribed: true, banks: row.banks, setup: row.setup });
  const { id } = await deps.resend.upsertContact(fields, { signal });
  return { contactId: id, contactEmailHash: await emailHash(email) };
}

/** A value @nett/core's plan says is there: its absence is a bug in this module, not in the data. */
function present<T>(value: T | null, what: string): T {
  if (value === null) throw new TypeError(`news sync: the plan needs the ${what}`);
  return value;
}

/** Makes Resend hold what the row says, by @nett/core's plan. */
async function apply(deps: SyncDeps, row: NewsContactRow, signal: AbortSignal): Promise<Held> {
  const hash = row.email === null ? null : await emailHash(row.email);
  const action = contactAction({
    subscribed: row.state === 'subscribed',
    hasContact: row.resendContactId !== null,
    addressChanged:
      row.ownerId !== null && hash !== null && row.contactEmailHash !== null && hash !== row.contactEmailHash,
    hasAddress: row.email !== null,
  });
  if (action === 'none') return NONE;
  if (action === 'create') return create(deps, row, present(row.email, 'address'), signal);
  const contactId = present(row.resendContactId, 'contact');
  if (action === 'unsubscribe') {
    const done = await deps.resend.updateContact(contactId, { unsubscribed: true }, { signal });
    return done === 'absent' ? NONE : { contactId, contactEmailHash: row.contactEmailHash };
  }
  if (action === 'replace') {
    const made = await create(deps, row, present(row.email, 'address'), signal);
    if (made.contactId !== contactId) await deps.resend.deleteContact(contactId, { signal });
    return made;
  }
  const properties = contactProperties(row.banks, row.setup);
  const done = await deps.resend.updateContact(contactId, { unsubscribed: false, properties }, { signal });
  if (done === 'updated') return { contactId, contactEmailHash: row.contactEmailHash ?? hash };
  // Deleted in Resend's dashboard while Nett's record says subscribed: made again, when there is an
  // address to make it with (a footer address is dropped once Resend holds it).
  return row.email === null ? NONE : create(deps, row, row.email, signal);
}

/**
 * Syncs one claimed subscriber: 'synced'; 'stale' when a newer push finished first (due again at
 * once); 'gone' when the subscriber went meanwhile (an account's
 * new contact is then queued for deletion by the database); 'failed' (due again after a backoff);
 * 'stopped' when `signal` ended the call (the lease runs out and it is due again).
 */
export async function syncSubscriber(
  deps: SyncDeps,
  row: NewsContactRow,
  run: { now: Date; signal: AbortSignal },
): Promise<SyncOutcome> {
  const held = await apply(deps, row, run.signal).catch((error: unknown) => ({ error }));
  if ('error' in held) {
    if (isResendStop(held.error)) return 'stopped';
    deps.onError?.('news sync', held.error);
    const next = new Date(run.now.getTime() + backoffMs(row.attempts + 1, resendWaitMs(held.error)));
    await failNewsContact(deps.sql, row.id, next, errorCode(held.error));
    return 'failed';
  }
  const finished = await finishNewsContact(deps.sql, {
    id: row.id,
    revision: row.revision,
    contactId: held.contactId,
    contactEmailHash: held.contactEmailHash,
    ownerId: row.ownerId,
    now: run.now,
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
