/**
 * The auth.users trigger (news_on_auth_user, D-188): an account's address change takes the owner's
 * lock before it touches the account's row, as every path does (so it never deadlocks with a person's
 * own opt-in or a footer confirmation), and it never loses the change: when it cannot take its locks
 * the address change still commits and leaves the row unknown and due for a full push.
 *
 * Two connections, so the rows are committed: each test owns its user and address, removed after.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from '../../../src/db.ts';
import { deleteTestUsers, supabaseAdminSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { blockedBy, openHolder, settled } from '../lock-kit.ts';
import type { HeldConnection } from '../lock-kit.ts';
import { address, confirmedUser, emailHash, footerSubscriber, forgetAddress } from './kit.ts';

/** The address change, as Auth writes it: 'changed' once it commits. */
async function changeAddress(pool: Sql, user: TestUser, email: string): Promise<'changed'> {
  await pool`update auth.users set email = ${email} where id = ${user.userId}`;
  return 'changed';
}

/** The account's row locked, as a person's own opt-in locks it after the owner's lock. */
async function lockRowOf(holder: HeldConnection, user: TestUser): Promise<'locked'> {
  await holder`select 1 from nett.news_subscribers where owner_id = ${user.userId} for update`;
  return 'locked';
}

interface RowState {
  unknown: boolean;
  due: boolean;
  old_addresses: string[];
}

describe('news: the auth.users trigger', () => {
  const users: TestUser[] = [];
  const addresses: string[] = [];
  let admin: Sql;
  /** Second and third admin pools: each admin pool has one connection. */
  let holderPool: Sql;
  let changerPool: Sql;

  beforeAll(() => {
    admin = supabaseAdminSql();
    holderPool = supabaseAdminSql();
    changerPool = supabaseAdminSql();
  });

  afterAll(async () => {
    await deleteTestUsers(...users);
    for (const email of addresses) {
      // oxlint-disable-next-line no-await-in-loop -- a few addresses, one after another
      await forgetAddress(admin, email);
    }
    await Promise.all([
      admin.end({ timeout: 5 }),
      holderPool.end({ timeout: 5 }),
      changerPool.end({ timeout: 5 }),
    ]);
  });

  /** A confirmed account with a subscribed row Resend surely holds (synced, never due by itself). */
  async function subscribedAccount(label: string): Promise<TestUser> {
    const user = await confirmedUser(label);
    users.push(user);
    await admin`insert into nett.news_subscribers (owner_id, state, state_at, revision, synced_revision,
      next_sync_at, synced_state, created_at)
      values (${user.userId}, 'subscribed', now(), 2, 2, now() + interval '100 years', 'subscribed', now())`;
    return user;
  }

  async function rowOf(user: TestUser): Promise<RowState | undefined> {
    const [row] = await admin<RowState[]>`
      select synced_state is null and synced_revision < revision as unknown, next_sync_at <= now() as due,
             other_addresses as old_addresses
      from nett.news_subscribers where owner_id = ${user.userId}`;
    return row;
  }

  it('takes the owner’s lock before the row, so a person’s own opt-in holding it never deadlocks with it', async () => {
    const user = await subscribedAccount('news-trigger-order');
    const next = address('news-trigger-order-new');
    addresses.push(next);
    // The new address subscribed in the footer: the change must merge it, not lose it to a deadlock
    // (the trigger warns instead of failing, so a deadlock would only show as a merge not made).
    await admin`insert into nett.news_subscribers (email_hash, email, state, state_at, revision, synced_revision,
      next_sync_at, created_at)
      values (${await emailHash(next)}, ${next}, 'subscribed', now(), 1, 1, now() + interval '100 years', now())`;
    const { holder, pid } = await openHolder(holderPool);
    try {
      // The person's own opt-in: the owner's lock first, then the row.
      await holder`select pg_advisory_xact_lock(hashtextextended(${`nett.news.owner:${user.userId}`}, 0))`;
      const changing = settled(changeAddress(changerPool, user, next));
      await blockedBy(pid);
      // The trigger waits on the owner's lock without holding the row: the opt-in can take it.
      const row = await settled(lockRowOf(holder, user));
      await holder`commit`;
      const change = await changing;
      expect({ row, change, after: await rowOf(user), footer: await footerSubscriber(next) }).toStrictEqual({
        row: 'locked',
        change: 'changed',
        after: { unknown: true, due: true, old_addresses: [user.email] },
        footer: null,
      });
    } finally {
      holder.release();
    }
  });

  it('still commits the address change and leaves the row unknown and due when it cannot take its locks', async () => {
    const user = await subscribedAccount('news-trigger-timeout');
    const next = address('news-trigger-timeout-new');
    const { holder } = await openHolder(holderPool);
    try {
      await holder`select pg_advisory_xact_lock(hashtextextended(${`nett.news.owner:${user.userId}`}, 0))`;
      const change = await settled(
        changerPool.begin(async (tx) => {
          await tx`set local lock_timeout = '200ms'`;
          await tx`update auth.users set email = ${next} where id = ${user.userId}`;
          return 'changed';
        }),
      );
      await holder`commit`;
      const [auth] = await admin<{ email: string }[]>`select email from auth.users where id = ${user.userId}`;
      expect({ change, email: auth?.email, after: await rowOf(user) }).toStrictEqual({
        change: 'changed',
        email: next,
        after: { unknown: true, due: true, old_addresses: [user.email] },
      });
    } finally {
      holder.release();
    }
  });
});
