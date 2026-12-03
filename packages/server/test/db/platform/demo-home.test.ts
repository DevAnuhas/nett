/**
 * The demo must look right on any day it is shown: seeded (real use-cases, real engine) from the
 * scenario regenerated to end yesterday, its Home must show a positive Safe to spend that is not
 * over budget, a current pay cycle, accounts verified within the last month, and at least one open
 * question that is not misleading.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { OptionAction } from '@nett/core/types.ts';
import { getBalances } from '../../../src/accounts.ts';
import type { AccountSummary, QuestionCard, SafeToSpend } from '../../../src/contracts.ts';
import { getSafeToSpend } from '../../../src/planning.ts';
import { demoLastDay, matchAnswer, resetDemoWorkspace, storyInstant } from '../../../src/platform/demo.ts';
import type { DemoScenario, ScenarioAnswer } from '../../../src/platform/demo.ts';
import { listOpenQuestions } from '../../../src/review.ts';
import { anchoredDemoScenario } from '../../../../../scripts/lib/demo/anchored.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';

const TIME_ZONE = 'Asia/Colombo';
const DAY_MS = 86_400_000;

/** Kinds that only appear when something went wrong while seeding (the scenario has none of them). */
const DEFECT_KINDS = new Set([
  'never_posted',
  'amount_mismatch',
  'cancel_ambiguous',
  'route_account',
  'fee_pattern',
]);

/**
 * What Nett's best guess may do for each kind of true answer: file it as the same kind of money,
 * or ask for something else. Income for a car sale or a transfer for a purchase would mislead.
 */
const FITTING_GUESSES: Record<ScenarioAnswer['type'], ReadonlySet<OptionAction['type']>> = {
  categorize: new Set(['categorize', 'split', 'something_else']),
  category_transfer: new Set(['categorize', 'something_else']),
  split: new Set(['split', 'categorize', 'something_else']),
  person: new Set(['person', 'something_else']),
  income: new Set(['income', 'something_else']),
  investment: new Set(['transfer', 'something_else']),
  other: new Set(['something_else']),
};

interface Home {
  safe: SafeToSpend;
  places: AccountSummary[];
  questions: QuestionCard[];
}

function daysBefore(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) - days * DAY_MS).toISOString().slice(0, 10);
}

/** Safe to spend violations: not positive, over budget, spending recorded today, no current cycle. */
function safeToSpendProblems(safe: SafeToSpend, today: string): string[] {
  const problems: string[] = [];
  if (safe.today.minor <= 0) problems.push(`safe to spend is ${safe.today.minor}`);
  if (safe.overBy !== null) problems.push(`over today's share by ${safe.overBy.minor}`);
  if (safe.provisional || safe.cycle === null) return [...problems, 'no current pay cycle'];
  if (safe.cycle.spentToday.minor !== 0) problems.push('the seed recorded spending today');
  if (safe.cycle.startsOn > today || safe.cycle.endsOn < today) {
    problems.push(`cycle ${safe.cycle.startsOn}..${safe.cycle.endsOn} does not contain ${today}`);
  }
  return problems;
}

/** Statement-backed places not verified within the last month (31 days). */
function staleAccounts(places: readonly AccountSummary[], today: string): string[] {
  const since = daysBefore(today, 31);
  return places
    .filter((p) => p.kind === 'bank' || p.kind === 'credit_card')
    .filter((p) => (p.verification?.verifiedAsOf ?? '0000-00-00') < since)
    .map((p) => `${p.name}: verified to ${p.verification?.verifiedAsOf ?? 'never'}`);
}

/** Why an open question would mislead a visitor, or null when it is a fair question. */
function misleading(q: QuestionCard, scenario: DemoScenario, safe: SafeToSpend): string | null {
  if (DEFECT_KINDS.has(q.kind)) return 'a seeding defect';
  if (q.kind === 'savings_transfer') {
    return safe.cycle === null ? 'payday question without a current cycle' : null;
  }
  const txn = q.transaction;
  if (txn === null) return null;
  const { firstDay, lastDay } = scenario.story;
  if (txn.purchaseDate < firstDay || txn.purchaseDate > lastDay) return 'outside the story';
  if (txn.state === 'void') return 'about a void transaction';
  if (q.amount !== null && Math.abs(q.amount.minor) !== Math.abs(txn.amount.minor)) return 'amount differs';
  const truth = matchAnswer(q, scenario.answers);
  if (truth === null) return 'subject not in the scenario';
  const best = q.options.find((o) => o.id === q.bestOptionId);
  const fits = best !== undefined && FITTING_GUESSES[truth.plan.answer.type].has(best.action.type);
  return fits ? null : `best guess "${best?.label ?? '?'}" for a ${truth.plan.answer.type}`;
}

function misleadingQuestions(
  questions: readonly QuestionCard[],
  scenario: DemoScenario,
  safe: SafeToSpend,
): string[] {
  return questions.flatMap((q) => {
    const why = misleading(q, scenario, safe);
    return why === null ? [] : [`${q.prompt}: ${why}`];
  });
}

async function seedAndOpenHome(
  user: TestUser,
  today: string,
): Promise<{ home: Home; scenario: DemoScenario }> {
  const scenario = anchoredDemoScenario(daysBefore(today, 1));
  await resetDemoWorkspace(testSql(), user.userId, scenario);
  const now = storyInstant(scenario.story, today, '10:00');
  const home = await asUser(
    user,
    async (ctx) => ({
      safe: await getSafeToSpend(ctx),
      places: await getBalances(ctx),
      questions: await listOpenQuestions(ctx, { limit: 50 }),
    }),
    { now },
  );
  return { home, scenario };
}

describe('the demo on an arbitrary day', () => {
  let demo: TestUser;

  beforeAll(async () => {
    demo = await createTestUser('demo-home');
    await testSql()`update nett.profiles set is_demo = true where owner_id = ${demo.userId}`;
  });

  afterAll(async () => {
    await deleteTestUsers(demo);
  });

  it('ends the regenerated story yesterday in the owner time zone', () => {
    // 20:00 UTC on 31 Dec is already 1 Jan in Colombo (+05:30), so yesterday is 31 Dec.
    expect([
      demoLastDay(new Date('2026-12-31T20:00:00Z'), TIME_ZONE),
      demoLastDay(new Date('2026-12-31T10:00:00Z'), TIME_ZONE),
      demoLastDay(new Date('2028-03-01T00:30:00Z'), TIME_ZONE),
    ]).toStrictEqual(['2026-12-31', '2026-12-30', '2028-02-29']);
  });

  // Production right now (two days past the fixtures), a story crossing 29 February, a distant date.
  it.each(['2026-12-04', '2028-03-01', '2031-08-17'])('holds every Home invariant on %s', async (today) => {
    const { home, scenario } = await seedAndOpenHome(demo, today);
    expect(scenario.story.lastDay).toBe(daysBefore(today, 1));
    expect({
      safeToSpend: safeToSpendProblems(home.safe, today),
      staleAccounts: staleAccounts(home.places, today),
      noOpenQuestion: home.questions.length === 0,
      misleading: misleadingQuestions(home.questions, scenario, home.safe),
    }).toStrictEqual({ safeToSpend: [], staleAccounts: [], noOpenQuestion: false, misleading: [] });
  });
});
