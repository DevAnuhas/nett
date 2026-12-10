/**
 * A footer confirmation racing an account's confirmation of the same address (news_confirm,
 * footer.ts confirm, D-188): the confirmation reads the owner again under the address's lock and is
 * refused as retryable (40001) rather than recorded on a stale owner, and confirm() tries once more
 * at once, recording the consent on the account. Two connections, so the rows are committed: each
 * test owns its user and address, removed after.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from '../../../src/db.ts';
import { clockOf } from '../../../src/news/deps.ts';
import type { NewsDeps } from '../../../src/news/deps.ts';
import { confirm, subscribeFromFooter } from '../../../src/news/footer.ts';
import { confirmFooterSignup } from '../../../src/news/system.ts';
import { tokenHash } from '../../../src/news/tokens.ts';
import { fakeResend } from '../../support/resend-fake.ts';
import { deleteTestUsers, supabaseAdminSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { blockedBy, openHolder, settled } from '../lock-kit.ts';
import {
  address,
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

describe('news: a footer confirmation racing an account', () => {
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

  /**
   * A footer confirmation for `email` that waits on the address's lock while the account confirms
   * that address (its own merge finds no footer row yet), then runs on: what `call` answered, and the
   * account's and the footer's rows after.
   */
  async function confirmDuringAccountConfirm(
    label: string,
    call: (deps: NewsDeps, token: string) => Promise<unknown>,
  ): Promise<{ answer: unknown; account: string | undefined; footer: unknown }> {
    const email = address(label);
    addresses.push(email);
    const user = await userWithAddress(email, false);
    users.push(user);
    const resend = fakeResend();
    const today = days.take();
    const deps = newsDeps(resend, { now: () => today });
    await subscribeFromFooter(deps, { email, source: 'footer', consentVersion: 'v1', ip: testIp() });
    const token = tokenSentTo(resend, email);
    const { holder, pid } = await openHolder(holderPool);
    try {
      await holder`select pg_advisory_xact_lock(hashtextextended(${`nett.news:${await emailHash(email)}`}, 0))`;
      await holder`update auth.users set email_confirmed_at = now() where id = ${user.userId}`;
      const answer = settled(call(deps, token));
      await blockedBy(pid);
      await holder`commit`;
      const settledAnswer = await answer;
      const [account, footer] = await Promise.all([subscriberOf(user.userId), footerSubscriber(email)]);
      return { answer: settledAnswer, account: account?.state, footer };
    } finally {
      holder.release();
    }
  }

  it('refuses a footer confirmation as retryable when an account confirmed the address while it waited', async () => {
    const outcome = await confirmDuringAccountConfirm('news-merge-race', async (deps, token) =>
      confirmFooterSignup(deps.sql, await tokenHash(token), clockOf(deps)),
    );
    expect(outcome).toStrictEqual({ answer: '40001', account: undefined, footer: null });
  });

  it('confirms once more at once after that refusal, and records the consent on the account', async () => {
    const outcome = await confirmDuringAccountConfirm('news-merge-retry', async (deps, token) =>
      confirm(deps, token),
    );
    expect(outcome).toStrictEqual({ answer: 'confirmed', account: 'subscribed', footer: null });
  });
});
