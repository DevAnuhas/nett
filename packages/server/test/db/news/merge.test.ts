/**
 * A footer subscription joining an account (news_adopt_footer, news_confirm, D-188): one person is
 * one record, welcomed once, and the merge never deadlocks or records on a stale owner.
 *
 * The welcome cases run in a rolled-back admin transaction (jobs-kit.ts). The two races need two
 * connections, so their rows are committed: each test owns its user and address, removed after, and
 * its rows are never due for a sync or a welcome another file could claim.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { one } from '../../../src/db.ts';
import type { Sql, TxSql } from '../../../src/db.ts';
import { sqlState } from '../../../src/access.ts';
import { confirm, subscribeFromFooter } from '../../../src/news/footer.ts';
import { fakeResend } from '../../support/resend-fake.ts';
import { inRollback } from '../billing/kit.ts';
import { deleteTestUsers, supabaseAdminSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { blockedBy } from '../lock-kit.ts';
import { at, subscriber } from './jobs-kit.ts';
import {
  HOUR,
  address,
  confirmedUser,
  emailHash,
  footerSubscriber,
  forgetAddress,
  newsDays,
  newsDeps,
  subscriberOf,
  testIp,
  tokenSentTo,
  userWithAddress,
} from './kit.ts';

/** A row's consent state and welcome, as a merge case sets it and reads it back. */
interface Welcome {
  state: 'subscribed' | 'withdrawn';
  state_at: Date;
  welcome_sent_at: Date | null;
  welcome_due_at: Date | null;
  welcome_first_due_at: Date | null;
}

async function setWelcome(tx: TxSql, id: string, w: Welcome): Promise<void> {
  await tx`update nett.news_subscribers set state = ${w.state}, state_at = ${w.state_at},
    welcome_sent_at = ${w.welcome_sent_at}, welcome_due_at = ${w.welcome_due_at},
    welcome_first_due_at = ${w.welcome_first_due_at} where id = ${id}`;
}

type Held = Awaited<ReturnType<Sql['reserve']>>;

/** How a call ended: what it returned, or the Postgres error's code. */
async function settled<T>(work: Promise<T>): Promise<T | string | null> {
  try {
    return await work;
  } catch (error) {
    return sqlState(error);
  }
}

/** A transaction on its own connection, to hold locks while another call runs: it and its backend. */
async function openHolder(pool: Sql): Promise<{ holder: Held; pid: number }> {
  const holder = await pool.reserve();
  await holder`begin`;
  const me = one(await holder<{ pid: number }[]>`select pg_backend_pid() as pid`, 'backend');
  return { holder, pid: me.pid };
}

async function lockRow(holder: Held, id: string): Promise<'locked'> {
  await holder`select 1 from nett.news_subscribers where id = ${id} for update`;
  return 'locked';
}

const T1 = at(HOUR);
const T2 = at(2 * HOUR);
const T3 = at(3 * HOUR);

/** A subscribed row: welcomed at `sent`, or due since `due`. */
function subscribed(stateAt: Date, welcome: { sent?: Date; due?: Date }): Welcome {
  return {
    state: 'subscribed',
    state_at: stateAt,
    welcome_sent_at: welcome.sent ?? null,
    welcome_due_at: welcome.due ?? null,
    welcome_first_due_at: welcome.sent === undefined ? (welcome.due ?? null) : null,
  };
}

const WITHDRAWN_NEVER_WELCOMED: Welcome = {
  state: 'withdrawn',
  state_at: T1,
  welcome_sent_at: null,
  welcome_due_at: null,
  welcome_first_due_at: null,
};

const MERGES: { name: string; account: Welcome; footer: Welcome; merged: Welcome }[] = [
  {
    name: 'welcomed in the footer, due on the account: not again',
    account: subscribed(T2, { due: T2 }),
    footer: subscribed(T1, { sent: T1 }),
    merged: { ...subscribed(T2, { sent: T1 }), welcome_first_due_at: T2 },
  },
  {
    name: 'welcomed on the account, due in the footer: not again',
    account: subscribed(T1, { sent: T1 }),
    footer: subscribed(T2, { due: T2 }),
    merged: subscribed(T2, { sent: T1 }),
  },
  {
    name: 'due on both: once, at the earlier, counting 7 days from the first',
    account: subscribed(T2, { due: T3 }),
    footer: subscribed(T1, { due: T1 }),
    merged: subscribed(T2, { due: T1 }),
  },
  {
    name: 'withdrawn account, later footer subscribe: the footer’s welcome',
    account: WITHDRAWN_NEVER_WELCOMED,
    footer: subscribed(T2, { due: T2 }),
    merged: subscribed(T2, { due: T2 }),
  },
  {
    name: 'a later withdrawal in the footer: no welcome due',
    account: subscribed(T1, { due: T1 }),
    footer: { ...WITHDRAWN_NEVER_WELCOMED, state_at: T2 },
    merged: { ...WITHDRAWN_NEVER_WELCOMED, state_at: T2, welcome_first_due_at: T1 },
  },
];

describe('news: a footer subscription joining an account', () => {
  const users: TestUser[] = [];
  const addresses: string[] = [];
  const days = newsDays();
  let admin: Sql;
  /** A second admin pool: the transaction that holds the locks (each admin pool has one connection). */
  let holderPool: Sql;

  beforeAll(() => {
    admin = supabaseAdminSql();
    holderPool = supabaseAdminSql();
  });

  afterAll(async () => {
    await deleteTestUsers(...users);
    for (const email of addresses) {
      // oxlint-disable-next-line no-await-in-loop -- a few addresses, one after another
      await forgetAddress(admin, email);
    }
    await days.forget(admin);
    await Promise.all([admin.end({ timeout: 5 }), holderPool.end({ timeout: 5 })]);
  });

  it.each(MERGES)('carries the welcome into the merge: $name', async ({ account, footer, merged }) => {
    const user = await confirmedUser('news-merge-welcome');
    users.push(user);
    const row = await inRollback(
      async (tx: TxSql) => {
        const accountId = await subscriber(tx, { ownerId: user.userId });
        const footerId = await subscriber(tx, { email: user.email });
        await setWelcome(tx, accountId, account);
        await setWelcome(tx, footerId, footer);
        await tx`select nett.news_adopt_footer(${user.userId})`;
        const [after] = await tx<Welcome[]>`
          select state, state_at, welcome_sent_at, welcome_due_at, welcome_first_due_at
          from nett.news_subscribers where owner_id = ${user.userId}`;
        const [left] = await tx<{ n: number }[]>`
          select count(*)::int as n from nett.news_subscribers where id = ${footerId}`;
        return { after, footerLeft: left?.n };
      },
      { sql: admin },
    );
    expect(row).toStrictEqual({ after: merged, footerLeft: 0 });
  });

  it('locks a merge’s two rows in id order, so a withdrawal locking them so never deadlocks with it', async () => {
    const user = await confirmedUser('news-merge-locks');
    users.push(user);
    addresses.push(user.email);
    // The account's row takes the lower id: the order a merge that locked the footer's row first
    // would have taken against the webhook's withdrawal, which locks them in id order.
    const [low = '', high = ''] = [crypto.randomUUID(), crypto.randomUUID()].toSorted();
    const never = '2999-01-01T00:00:00Z';
    await admin`insert into nett.news_subscribers (id, owner_id, state, state_at, revision, synced_revision,
      next_sync_at, created_at) values (${low}, ${user.userId}, 'subscribed', now(), 1, 1, ${never}, now())`;
    await admin`insert into nett.news_subscribers (id, email_hash, email, state, state_at, revision, synced_revision,
      next_sync_at, created_at) values (${high}, ${await emailHash(user.email)}, ${user.email}, 'subscribed', now(),
      1, 1, ${never}, now())`;
    async function merge(): Promise<string> {
      const [row] = await admin<
        { adopted: boolean }[]
      >`select nett.news_adopt_footer(${user.userId}) as adopted`;
      return String(row?.adopted);
    }
    const { holder, pid } = await openHolder(holderPool);
    try {
      await lockRow(holder, low);
      const merging = settled(merge());
      await blockedBy(pid);
      // The withdrawal goes on to the next row in id order: the merge must not be holding it.
      const second = await settled(lockRow(holder, high));
      await holder`commit`;
      const merged = await merging;
      const [account, footer] = await Promise.all([subscriberOf(user.userId), footerSubscriber(user.email)]);
      expect({ second, merged, account: account?.id, footer }).toStrictEqual({
        second: 'locked',
        merged: 'true',
        account: low,
        footer: null,
      });
    } finally {
      holder.release();
    }
  });

  it('refuses a footer confirmation as retryable when an account confirmed the address while it waited', async () => {
    const email = address('news-merge-race');
    addresses.push(email);
    const user = await userWithAddress(email, false);
    users.push(user);
    const resend = fakeResend();
    const today = days.take();
    const deps = newsDeps(resend, { now: () => today });
    await subscribeFromFooter(deps, { email, source: 'footer', consentVersion: 'v1', ip: testIp() });
    const token = tokenSentTo(resend, email);
    // The account confirms the address in a transaction that holds the address's lock: its own
    // merge finds no footer row yet.
    const { holder, pid } = await openHolder(holderPool);
    try {
      await holder`select pg_advisory_xact_lock(hashtextextended(${`nett.news:${await emailHash(email)}`}, 0))`;
      await holder`update auth.users set email_confirmed_at = now() where id = ${user.userId}`;
      // The footer confirmation read no account, and waits on the address.
      const first = settled(confirm(deps, token));
      await blockedBy(pid);
      await holder`commit`;
      const firstAnswer = await first;
      // The next tap reads the account and records the consent on it.
      const again = await confirm(deps, token);
      const [account, footer] = await Promise.all([subscriberOf(user.userId), footerSubscriber(email)]);
      expect({ firstAnswer, again, account: account?.state, footer }).toStrictEqual({
        firstAnswer: '40001',
        again: 'confirmed',
        account: 'subscribed',
        footer: null,
      });
    } finally {
      holder.release();
    }
  });
});
