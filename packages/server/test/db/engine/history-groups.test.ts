/**
 * history-aug-nov-2026 (contracts-5 §A): four months of ComBank history imported at once show the
 * groups and singles expected.json lists; five group answers leave only the two singles open, and
 * no question pushed (every purchase is history). Each test replays on its own user.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { addRule, answerGroup, getReviewQueue, listRules } from '../../../src/review.ts';
import type { ReviewQueue } from '../../../src/contracts.ts';
import { accounts, entries, one, planning } from '../../../src/index.ts';
import { loadActiveRules, loadHistory } from '../../../src/engine/context.ts';
import { loadPlaces } from '../../../src/engine/places.ts';
import { asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { placeId } from './helpers.ts';
import type { ExpectedJson } from './scenario-kit.ts';
import { loadExpected, replay, scenarioLedger } from './scenario-kit.ts';

const SCENARIO = 'history-aug-nov-2026';

async function queueOf(user: TestUser): Promise<ReviewQueue> {
  return asUser(user, async (ctx) => getReviewQueue(ctx, { limit: 50 }));
}

/** The queue in expected.json's terms. */
function asExpected(queue: ReviewQueue): NonNullable<ExpectedJson['questionGroups']> {
  return {
    groups: queue.groups.map((g) => ({
      label: g.label,
      kind: g.kind,
      count: g.count,
      totalMinor: g.total.minor,
      firstDate: g.firstDate,
      lastDate: g.lastDate,
    })),
    singles: queue.singles
      .map((s) => ({
        label: s.transaction?.merchant ?? '',
        kind: s.kind,
        date: s.transaction?.purchaseDate ?? '',
        amountMinor: s.transaction?.amount.minor ?? 0,
      }))
      .toSorted((a, b) => a.date.localeCompare(b.date) || a.label.localeCompare(b.label)),
  };
}

/** The category the scenario answers a merchant's purchases with. */
function categoryFor(expected: ExpectedJson, label: string): string {
  const answer = expected.questions?.find((q) => q.subject.merchant === label)?.answer;
  if (answer?.type !== 'categorize') throw new Error(`no category answer for ${label}`);
  return answer.category;
}

async function pushesOf(user: TestUser): Promise<number> {
  return asUser(user, async (ctx) => {
    const [row] = await ctx.tx<{ n: number }[]>`select count(*)::int as n from nett.notifications`;
    return row?.n ?? 0;
  });
}

describe('history-aug-nov-2026', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function replayed(label: string) {
    const ledger = await scenarioLedger(label);
    users.push(ledger.user);
    await replay(ledger, SCENARIO);
    return ledger;
  }

  it('shows exactly the groups and singles expected.json lists, without a single push', async () => {
    const { user } = await replayed('hist-queue');
    const expected = await loadExpected(SCENARIO);
    const queue = await queueOf(user);
    expect({
      queue: asExpected(queue),
      progress: queue.progress,
      pushes: await pushesOf(user),
    }).toStrictEqual({
      queue: expected.questionGroups,
      progress: { taught: 0, total: 5 },
      pushes: 0,
    });
  });

  it('five group answers leave only the two singles open, with five rules', async () => {
    const { user } = await replayed('hist-answer');
    const expected = await loadExpected(SCENARIO);
    const { groups } = await queueOf(user);
    for (const group of groups) {
      // oxlint-disable-next-line no-await-in-loop -- one answer after the other, as a person taps them
      await asUser(user, async (ctx) =>
        answerGroup(ctx, {
          groupKey: group.key,
          answer: {
            custom: {
              type: 'categorize',
              categoryId: await placeId(ctx, categoryFor(expected, group.label)),
            },
          },
        }),
      );
    }
    const after = await queueOf(user);
    const rules = await asUser(user, async (ctx) => listRules(ctx));
    expect({
      answered: groups.length,
      queue: asExpected(after),
      progress: after.progress,
      rules: rules.map((r) => r.hitCount).toSorted((a, b) => a - b),
    }).toStrictEqual({
      answered: 5,
      queue: { groups: [], singles: expected.questionGroups?.singles },
      progress: null,
      rules: [4, 6, 7, 9, 12],
    });
  });

  it('applies an agent group rule without counting that filing as trusted owner history', async () => {
    const { user } = await replayed('hist-agent-answer');
    const expected = await loadExpected(SCENARIO);
    const { groups } = await queueOf(user);
    const group = one(groups.slice(0, 1));
    await asUser(
      user,
      async (ctx) =>
        answerGroup(ctx, {
          groupKey: group.key,
          answer: {
            custom: {
              type: 'categorize',
              categoryId: await placeId(ctx, categoryFor(expected, group.label)),
            },
          },
        }),
      { actor: { type: 'agent_token', scope: 'read_write' } },
    );
    await asUser(user, async (ctx) => {
      const rules = await listRules(ctx);
      expect(rules.map((rule) => rule.createdVia)).toStrictEqual(['agent']);
      await expect(loadActiveRules(ctx)).resolves.toHaveLength(1);
      await expect(loadActiveRules(ctx, { ownerOnly: true })).resolves.toStrictEqual([]);
      const places = await loadPlaces(ctx);
      await expect(loadHistory(ctx, places, [group.label])).resolves.toStrictEqual(new Map());
    });
  });

  it('retains an archived category as historical intent without filing a new payment there', async () => {
    const user = await createTestUser('archived-history-destination');
    users.push(user);
    await asUser(
      user,
      async (ctx) => {
        const category = await accounts.createAccount(ctx, {
          kind: 'expense',
          name: 'Sample archived category',
        });
        const merchant = 'SAMPLE ARCHIVE TEST';
        const base = {
          description: merchant,
          merchant,
          direction: 'out',
          amount: { minor: 120_000, currency: 'LKR' },
        } as const;
        for (const date of ['2026-11-01', '2026-11-08', '2026-11-15']) {
          // oxlint-disable-next-line no-await-in-loop -- record owner choices in their original date order
          await entries.addTransaction(ctx, { ...base, date, categoryId: category.id });
        }
        await accounts.archiveAccount(ctx, category.id);
        const places = await loadPlaces(ctx);
        const veto = await loadHistory(ctx, places, [merchant]);
        expect(veto.get(merchant)).toStrictEqual(
          Array.from({ length: 3 }, () => ({ type: 'categorize', categoryId: category.id })),
        );
        const payment = await entries.addTransaction(ctx, { ...base, date: '2026-11-22' });
        const filed = await ctx.tx<{ role: string }[]>`select a.system_role as role from nett.ledger_lines l
        join nett.accounts a on a.id = l.account_id where l.transaction_id = ${payment.id} and l.amount_minor > 0`;
        expect([...filed]).toStrictEqual([{ role: 'uncategorised' }]);
      },
      { now: new Date('2026-11-23T10:00:00Z') },
    );
  });

  it('keeps matching rules and templates but never files a new payment to their archived destinations', async () => {
    const user = await createTestUser('archived-rule-and-template');
    users.push(user);
    await asUser(
      user,
      async (ctx) => {
        const category = await accounts.createAccount(ctx, { kind: 'expense', name: 'Sample old category' });
        const person = await accounts.createAccount(ctx, { kind: 'person', name: 'Sample Ama' });
        await addRule(ctx, {
          matchField: 'merchant',
          matchOp: 'equals',
          pattern: 'SAMPLE RULE CAFE',
          action: { type: 'categorize', categoryId: category.id },
        });
        await planning.setPlan(ctx, {
          section: 'shared_bill',
          template: {
            name: 'Sample shared charge',
            matchPattern: 'SAMPLE TEMPLATE CAFE',
            myCategoryId: category.id,
            myWeight: 1,
            shares: [{ personId: person.id, weight: 1 }],
          },
        });
        await accounts.archiveAccount(ctx, category.id);
        const add = async (merchant: string) =>
          entries.addTransaction(ctx, {
            merchant,
            description: merchant,
            direction: 'out',
            amount: { minor: 120_000, currency: 'LKR' },
            date: '2026-11-22',
          });
        const rulePayment = await add('SAMPLE RULE CAFE');
        const templatePayment = await add('SAMPLE TEMPLATE CAFE');
        const filed = await ctx.tx<{ role: string }[]>`select a.system_role as role from nett.ledger_lines l
        join nett.accounts a on a.id = l.account_id
        where l.transaction_id in (${rulePayment.id}, ${templatePayment.id}) and l.amount_minor > 0`;
        expect([...filed]).toStrictEqual([{ role: 'uncategorised' }, { role: 'uncategorised' }]);
      },
      { now: new Date('2026-11-23T10:00:00Z') },
    );
  });

  it('keeps the share of an archived participant in an existing shared-bill template', async () => {
    const user = await createTestUser('archived-shared-participant');
    users.push(user);
    await asUser(
      user,
      async (ctx) => {
        const category = await accounts.createAccount(ctx, {
          kind: 'expense',
          name: 'Sample shared category',
        });
        const person = await accounts.createAccount(ctx, { kind: 'person', name: 'Sample Ama' });
        const merchant = 'SAMPLE SHARED BILL';
        await planning.setPlan(ctx, {
          section: 'shared_bill',
          template: {
            name: 'Sample shared payment',
            matchPattern: merchant,
            myCategoryId: category.id,
            myWeight: 1,
            shares: [{ personId: person.id, weight: 1 }],
          },
        });
        await accounts.archiveAccount(ctx, person.id);
        const payment = await entries.addTransaction(ctx, {
          merchant,
          description: merchant,
          direction: 'out',
          amount: { minor: 120_000, currency: 'LKR' },
          date: '2026-11-22',
        });
        const share = one(
          await ctx.tx<{ amount_minor: number }[]>`select amount_minor from nett.ledger_lines
        where transaction_id = ${payment.id} and account_id = ${person.id}`,
        );
        expect(share.amount_minor).toBe(60_000);
      },
      { now: new Date('2026-11-23T10:00:00Z') },
    );
  });
});
