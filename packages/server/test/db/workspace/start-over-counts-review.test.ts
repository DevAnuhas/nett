/**
 * Review of PR #67: Start over's counts must say something for every thing of the person's own it
 * deletes. An income category the person added (an `income` place, no system role) that no income
 * source uses is wiped by the reset, yet countStartOverThings counts only expense categories and
 * income profiles, so "Your accounts, categories and people" says nothing for it, as if the line
 * held nothing of theirs. Each test makes its own users.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { countStartOverThings, resetWorkspace, startOverCountText } from '../../../src/workspace.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';

const NOW = new Date('2027-02-02T10:00:00+05:30');
const PLACES = 'Your accounts, categories and people';

/** What the confirmation screen says under the places line. */
async function placesSummary(user: TestUser): Promise<string | null> {
  const lines = await asUser(user, async (ctx) => startOverCountText(await countStartOverThings(ctx)), {
    readOnly: true,
  });
  return lines.find((line) => line.label === PLACES)?.summary ?? null;
}

async function ownIncomeCategories(user: TestUser): Promise<number> {
  const [row] = await testSql()<{ n: number }[]>`
    select count(*)::int as n from nett.accounts
    where owner_id = ${user.userId} and kind = 'income' and system_role is null`;
  return row?.n ?? 0;
}

describe('review: Start over counts the person’s own income categories', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function owner(label: string): Promise<TestUser> {
    const user = await createTestUser(label);
    users.push(user);
    return user;
  }

  it('says something under the places line for an income category the reset deletes', async () => {
    const me = await owner('rv35-income-category');
    await testSql()`
      insert into nett.accounts (owner_id, kind, name) values (${me.userId}, 'income', 'Freelance')`;
    const summary = await placesSummary(me);
    await asUser(me, async (ctx) => resetWorkspace(ctx, { trackFrom: '2027-02-01' }), { now: NOW });
    // The reset deleted it, so the line held something of the person's: it must not read as empty.
    expect({ before: summary !== null, afterReset: await ownIncomeCategories(me) }).toStrictEqual({
      before: true,
      afterReset: 0,
    });
  });
});
