/**
 * The sync's contract (docs/email.md "The sync's contract", D-188): Nett plans nothing for a row only
 * when its last report was a definite success at the current epoch, for the current address and
 * contact. Anything else (a stop, a lost answer, a merge, an address change) is unknown, and an
 * unknown row gets a full push by address: a withdrawn row's address is unsubscribed at Resend and
 * every other contact Nett stored for it goes.
 *
 * Isolation: a rolled-back admin transaction on a 1990 clock (jobs-kit.ts).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql, TxSql } from '../../../src/db.ts';
import { syncSubscriber } from '../../../src/news/sync.ts';
import { fakeResend, resendOutage, resendStop } from '../../support/resend-fake.ts';
import type { FakeResend } from '../../support/resend-fake.ts';
import { inRollback } from '../billing/kit.ts';
import { deleteTestUsers, supabaseAdminSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { at, claimOne, jobDeps, poolOf, runJob, stateOf, subscriber } from './jobs-kit.ts';
import { DAY, HOUR, address, confirmedUser } from './kit.ts';

const NO_PROPERTIES = { banks: '', setup: '' };
const MINUTE = 60_000;
/** Past the 2 minutes a lost answer holds a subscriber's next push back (settle_until). */
const SETTLED = 3 * MINUTE;

/** Each address's contact at Resend: whether it is subscribed, or absent. */
function atResend(resend: FakeResend, ...emails: string[]): (boolean | 'absent')[] {
  return emails.map((email) => {
    const contact = resend.contactFor(email);
    return contact === undefined ? 'absent' : !contact.unsubscribed;
  });
}

async function record(tx: TxSql, id: string, state: 'subscribed' | 'withdrawn', when: Date): Promise<void> {
  const source = state === 'subscribed' ? 'settings' : 'unsubscribe_link';
  const version = state === 'subscribed' ? 'settings-v1' : null;
  await tx`select nett.news_record(${id}, ${state}, ${source}, ${version}, null, ${when}, false)`;
}

/**
 * Resend before the merge: the footer address's contact, subscribed, and the account's own for an
 * older address (unsubscribed), when it ever had one.
 */
async function seededResend(
  older: string,
  footerAddress: string,
  accountContact: boolean,
): Promise<{ resend: FakeResend; own: { contactId?: string; contactEmail?: string }; footers: string }> {
  const resend = fakeResend();
  const own: { contactId?: string; contactEmail?: string } = {};
  if (accountContact) {
    const made = await resend.upsertContact({ email: older, unsubscribed: true, properties: NO_PROPERTIES });
    own.contactId = made.id;
    own.contactEmail = older;
  }
  const footers = await resend.upsertContact({
    email: footerAddress,
    unsubscribed: false,
    properties: NO_PROPERTIES,
  });
  return { resend, own, footers: footers.id };
}

/** This account's deletion follow-ups, moved onto the test's 1990 clock (the trigger stamps now()). */
async function followupsAt(tx: TxSql, user: TestUser, when: Date): Promise<void> {
  await tx`update nett.deletion_followups set created_at = ${when}, next_attempt_at = ${when}
    where kind = 'resend_contact' and subject like ${`${user.userId}:%`}`;
}

/** The account's address is now `email` (confirmed), as Auth writes it. */
async function readdress(tx: TxSql, user: TestUser, email: string): Promise<void> {
  await tx`update auth.users set email = ${email}, email_confirmed_at = ${at(0)} where id = ${user.userId}`;
}

describe('news sync: unknown means a full push by address', () => {
  const users: TestUser[] = [];
  let admin: Sql;

  beforeAll(() => {
    admin = supabaseAdminSql();
  });

  afterAll(async () => {
    await deleteTestUsers(...users);
    await admin.end({ timeout: 5 });
  });

  async function person(label: string): Promise<TestUser> {
    const user = await confirmedUser(label);
    users.push(user);
    return user;
  }

  async function rolledBack<T>(fn: (tx: TxSql) => Promise<T>): Promise<T> {
    return inRollback(fn, { sql: admin });
  }

  describe('a footer subscription merged into a withdrawn account', () => {
    it.each([
      { variant: 'the account has its own contact for an older address', accountContact: true },
      { variant: 'the account never had a contact', accountContact: false },
    ])(
      'leaves no contact subscribed, and the account’s deletion removes them all ($variant)',
      async ({ accountContact }) => {
        const user = await person('news-rule-merge');
        const [older, footerAddress] = [address('news-rule-older'), address('news-rule-footer')];
        const { resend, own, footers } = await seededResend(older, footerAddress, accountContact);
        const outcome = await rolledBack(async (tx) => {
          await readdress(tx, user, older);
          // The account withdrew (on its older address) and Resend heard it; the footer address,
          // subscribed and synced, belongs to the same person.
          await subscriber(tx, {
            ownerId: user.userId,
            state: 'withdrawn',
            syncedState: 'withdrawn',
            synced: true,
            ...own,
          });
          await subscriber(tx, {
            email: footerAddress,
            contactId: footers,
            contactEmail: footerAddress,
            syncedState: 'subscribed',
            synced: true,
          });
          // The account takes the footer's address: the footer subscription joins it, withdrawn.
          await readdress(tx, user, footerAddress);
          const synced = await runJob(tx, jobDeps(resend), 'news.sync_contacts', at(HOUR));
          const [row] = await tx<{ state: string; synced: boolean }[]>`
          select state, synced_revision = revision as synced from nett.news_subscribers where owner_id = ${user.userId}`;
          const afterSync = atResend(resend, footerAddress, older);
          await tx`delete from auth.users where id = ${user.userId}`;
          await followupsAt(tx, user, at(HOUR));
          const deletions = await runJob(tx, jobDeps(resend), 'news.resend_deletions', at(2 * HOUR));
          const { given_up: givenUp, failed } = deletions.counts;
          return { synced: synced.counts.synced, row, afterSync, deleted: { givenUp, failed } };
        });
        expect({ ...outcome, afterDeletion: atResend(resend, footerAddress, older) }).toStrictEqual({
          synced: 1,
          row: { state: 'withdrawn', synced: true },
          // The footer's contact is the address's now, unsubscribed; the older one is gone.
          afterSync: [false, 'absent'],
          deleted: { givenUp: 0, failed: 0 },
          afterDeletion: ['absent', 'absent'],
        });
      },
    );
  });

  describe('a push that landed though its answer was lost, then a flip back', () => {
    it('unsubscribes a contact a lost create made, when the person withdraws', async () => {
      const user = await person('news-rule-create');
      const resend = fakeResend();
      resend.failNext('upsert', resendOutage(), { landed: true });
      const outcome = await rolledBack(async (tx) => {
        const id = await subscriber(tx, { ownerId: user.userId, state: 'withdrawn', synced: true });
        await record(tx, id, 'subscribed', at(HOUR));
        const first = await runJob(tx, jobDeps(resend), 'news.sync_contacts', at(HOUR));
        const made = atResend(resend, user.email);
        await record(tx, id, 'withdrawn', at(HOUR + MINUTE));
        // The lost answer holds the next push back 2 minutes, so a request Resend finishes late lands first.
        const held = await runJob(tx, jobDeps(resend), 'news.sync_contacts', at(HOUR + MINUTE));
        const second = await runJob(tx, jobDeps(resend), 'news.sync_contacts', at(HOUR + SETTLED));
        return {
          first: first.counts.failed,
          made,
          held: held.counts.claimed,
          second: second.counts.synced,
          row: await stateOf(tx, id),
        };
      });
      expect({ ...outcome, row: outcome.row?.synced, contact: atResend(resend, user.email) }).toStrictEqual({
        first: 1,
        made: [true],
        held: 0,
        second: 1,
        row: true,
        contact: [false],
      });
    });

    it.each([
      { variant: 'the hourly job’s answer was lost', failure: resendOutage, reported: 'failed' },
      {
        variant: 'a confirmation’s or an unsubscribe’s own sync was stopped at 5 s',
        failure: resendStop,
        reported: 'stopped',
      },
    ])(
      'unsubscribes a stored contact a lost re-subscribe reached ($variant)',
      async ({ failure, reported }) => {
        const user = await person('news-rule-stored');
        const resend = fakeResend();
        const contact = await resend.upsertContact({
          email: user.email,
          unsubscribed: true,
          properties: NO_PROPERTIES,
        });
        const outcome = await rolledBack(async (tx) => {
          const sql = poolOf(tx);
          const id = await subscriber(tx, {
            ownerId: user.userId,
            state: 'withdrawn',
            contactId: contact.id,
            contactEmail: user.email,
            syncedState: 'withdrawn',
            synced: true,
          });
          await record(tx, id, 'subscribed', at(HOUR));
          resend.failNext('update', failure(), { landed: true });
          resend.failNext('upsert', failure(), { landed: true });
          const first = await syncSubscriber({ sql, resend }, await claimOne(tx, at(HOUR), id), {
            now: at(HOUR),
            signal: new AbortController().signal,
          });
          const reached = atResend(resend, user.email);
          await record(tx, id, 'withdrawn', at(HOUR + MINUTE));
          const second = await runJob(tx, jobDeps(resend), 'news.sync_contacts', at(HOUR + SETTLED));
          return { first, reached, second: second.counts.synced };
        });
        expect({ ...outcome, contact: atResend(resend, user.email) }).toStrictEqual({
          first: reported,
          reached: [true],
          second: 1,
          contact: [false],
        });
      },
    );

    it('unsubscribes the new address’s contact a replace made, whose old contact’s delete failed', async () => {
      const user = await person('news-rule-replace');
      const older = address('news-rule-replace-old');
      const resend = fakeResend();
      const old = await resend.upsertContact({
        email: older,
        unsubscribed: false,
        properties: NO_PROPERTIES,
      });
      resend.failNext('delete', resendOutage());
      const outcome = await rolledBack(async (tx) => {
        const id = await subscriber(tx, {
          ownerId: user.userId,
          contactId: old.id,
          contactEmail: older,
          syncedState: 'subscribed',
          syncedProperties: { banks: [], setup: [] },
        });
        const first = await runJob(tx, jobDeps(resend), 'news.sync_contacts', at(HOUR));
        const made = atResend(resend, user.email, older);
        await record(tx, id, 'withdrawn', at(HOUR + MINUTE));
        const second = await runJob(tx, jobDeps(resend), 'news.sync_contacts', at(HOUR + DAY));
        return { first: first.counts.failed, made, second: second.counts.synced };
      });
      expect({ ...outcome, contacts: atResend(resend, user.email, older) }).toStrictEqual({
        first: 1,
        made: [true, true],
        second: 1,
        // The new address's contact is unsubscribed; the old address's is gone.
        contacts: [false, 'absent'],
      });
    });
  });
});
