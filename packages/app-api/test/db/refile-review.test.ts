/**
 * Review-19: refile (POST /v1/transactions/:id/refile) and its preview on payments that are not a
 * plain one-category spend. Each test seeds its own light user (Ama and Kamal are people, cash and
 * a wallet are money places).
 *
 * - A split bill: refile replaces the whole classification side with one category line, so the
 *   people's shares (what Ama and Kamal owe) vanish. The app's Undo (undo the rule, then PATCH back
 *   to the previous category) cannot bring a split back.
 * - A transfer between own places: the preview promises a rule and 200, the write refuses (400).
 */
import { afterAll, describe, expect, it } from 'vitest';
import { deleteTestUsers } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { appApi, errorCode, field, items, text, tickingClock } from './kit.ts';
import type { Api } from './kit.ts';
import { API_START, seedLightUser } from './seed.ts';
import type { Seeded } from './seed.ts';

interface Setup {
  seeded: Seeded;
  api: Api;
}

function ref(s: Setup, name: string): string {
  const value = s.seeded.refs[name];
  if (value === undefined) throw new Error(`no ref ${name}`);
  return value;
}

/** Every line's place name with its signed amount, money side included, sorted. */
async function lines(s: Setup, transactionId: string): Promise<string[]> {
  const detail = await s.api.call(s.seeded.user, 'GET', `/v1/transactions/${transactionId}`);
  return items(detail, 'lines')
    .map((l) => `${text(l, 'accountName')} ${String(field(l, 'amount', 'minor'))}`)
    .toSorted();
}

const PEOPLE = new Set(['Ama Perera', 'Kamal Silva']);

/** The people's lines of a payment (what Ama and Kamal owe), as `name amount`. */
async function peopleLines(s: Setup, transactionId: string): Promise<string[]> {
  const all = await lines(s, transactionId);
  return all.filter((l) => PEOPLE.has(l.slice(0, l.lastIndexOf(' '))));
}

/** A manual cash spend under Eating out, then re-classified with `classify` (no rule). */
async function spendFiledAs(s: Setup, description: string, classify: unknown): Promise<string> {
  const added = await s.api.call(s.seeded.user, 'POST', '/v1/transactions', {
    body: {
      amount: { minor: 90_000, currency: 'LKR' },
      direction: 'out',
      description,
      categoryId: ref(s, 'category:eating-out'),
    },
  });
  const id = text(added, 'id');
  const edited = await s.api.call(s.seeded.user, 'PATCH', `/v1/transactions/${id}`, {
    body: { classify, saveAsRule: false },
  });
  if (edited.status !== 200) throw new Error(`setup: classify failed (${edited.status})`);
  return id;
}

describe('review-19: refile on split bills and transfers', () => {
  const users: TestUser[] = [];

  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function setup(label: string): Promise<Setup> {
    const seeded = await seedLightUser(label);
    users.push(seeded.user);
    return { seeded, api: await appApi({ now: tickingClock(API_START), features: { refile: true } }) };
  }

  it("never drops the people's shares of a split bill", async () => {
    const s = await setup('review-refile-split');
    const id = await spendFiledAs(s, 'Sample dinner', {
      type: 'split',
      categoryId: ref(s, 'category:eating-out'),
      myWeight: 1,
      shares: [
        { personId: ref(s, 'person:ama'), weight: 1 },
        { personId: ref(s, 'person:kamal'), weight: 1 },
      ],
    });
    const before = await peopleLines(s, id);
    expect(before).toStrictEqual(['Ama Perera 30000', 'Kamal Silva 30000']);
    // Change category on the payment: either refused, or Ama and Kamal still owe their shares.
    await s.api.call(s.seeded.user, 'POST', `/v1/transactions/${id}/refile`, {
      body: { categoryId: ref(s, 'category:groceries') },
    });
    await expect(peopleLines(s, id)).resolves.toStrictEqual(before);
  });

  it('the preview refuses what the write refuses: a transfer between own places', async () => {
    const s = await setup('review-refile-transfer');
    const id = await spendFiledAs(s, 'Sample top up', {
      type: 'transfer',
      toAccountId: ref(s, 'account:wallet'),
    });
    const groceries = ref(s, 'category:groceries');
    const told = await s.api.call(s.seeded.user, 'GET', `/v1/transactions/${id}/refile-preview`, {
      query: { categoryId: groceries },
    });
    const done = await s.api.call(s.seeded.user, 'POST', `/v1/transactions/${id}/refile`, {
      body: { categoryId: groceries },
    });
    expect({ preview: `${told.status} ${errorCode(told)}` }).toStrictEqual({
      preview: `${done.status} ${errorCode(done)}`,
    });
  });
});
