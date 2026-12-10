/**
 * Removing a Resend contact Nett no longer needs (D-191): one a deleted account left, or one a
 * subscriber's full push left behind (an old address's, a merged footer subscription's). One routine
 * for both, so neither can delete a contact someone holds:
 *
 * - never one another subscriber holds now (Resend keeps one contact per address, so a new
 *   subscriber for the address may have found it): left alone, `held`;
 * - the tombstone is written before the call, so a push that finds or makes the contact meanwhile
 *   does not settle on it, and its next push makes a new one; it names the subscriber whose push
 *   removes it (`except`), so Resend's webhook for an unsubscribe made there before still reaches them;
 * - whether or not the delete lands (a lost answer may land later), every subscriber that stored the
 *   contact since the check is left unknown and due.
 */
import type { NewsDeps } from './deps.ts';
import { newsContactDeleted, newsContactHeld, tombstoneNewsContact } from './system.ts';

export type Removal = 'held' | 'deleted' | 'absent';

export async function removeContact(
  deps: Pick<NewsDeps, 'sql' | 'resend'>,
  contactId: string,
  opts: { now: Date; signal: AbortSignal; except: string | null },
): Promise<Removal> {
  if (await newsContactHeld(deps.sql, contactId, opts.except)) return 'held';
  await tombstoneNewsContact(deps.sql, contactId, { now: opts.now, subscriber: opts.except });
  try {
    const done = await deps.resend.deleteContact(contactId, { signal: opts.signal });
    return done === 'absent' ? 'absent' : 'deleted';
  } finally {
    await newsContactDeleted(deps.sql, contactId, { now: opts.now, except: opts.except });
  }
}
