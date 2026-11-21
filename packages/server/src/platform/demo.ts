/**
 * The demo workspace (ARCHITECTURE.md §8.1): wiped and reloaded from the `demo-3-months` scenario
 * through the real use-cases, so the demo shows exactly what Nett does with real input. Used by
 * `bun run seed:demo` and by the nightly reset in the hourly tick. Runtime-agnostic.
 *
 * Each step runs in its own RLS-scoped transaction as a system actor, in the order a real user
 * would go: places, plan, investments and goals, then the bank SMS as they arrived, then the
 * statements, then a few answered questions (which become rules).
 */
import type { Money } from '@nett/core/types.ts';
import type { AccountSummary, CreateAccountInput, SetPlanInput } from '../contracts.ts';
import { withUser } from '../db.ts';
import type { Actor, Ctx, Sql } from '../db.ts';
import { wipeDemoOwner } from '../system.ts';
import { DEMO_USE_CASES } from './demo-use-cases.ts';
import type { DemoUseCases } from './demo-use-cases.ts';

export interface DemoSms {
  sender: string;
  text: string;
  /** ISO 8601 with offset, as the phone received it. */
  receivedAt: string;
}

export interface DemoStatement {
  fileName: string;
  mimeType: string;
  bytes: Uint8Array;
}

export interface DemoScenario {
  /** Bank SMS in the order the phone received them. */
  sms: DemoSms[];
  /** Statement exports in the order the user would import them. */
  statements: DemoStatement[];
}

export type { DemoUseCases } from './demo-use-cases.ts';

export interface DemoSeedSummary {
  places: number;
  sms: Record<string, number>;
  imports: Record<string, number>;
  answered: number;
}

/** The scenario's synthetic bank accounts and people (docs/bank-formats.md, parsers scenarios). */
export const DEMO_PLACES: readonly CreateAccountInput[] = [
  {
    kind: 'bank',
    name: 'ComBank savings',
    currency: 'LKR',
    bankCode: 'combank',
    numberMasked: '8000000001',
    isSpendable: true,
    aliases: [
      { kind: 'account_number', value: '8000000001' },
      { kind: 'card_last4', value: '1234' },
    ],
  },
  {
    kind: 'bank',
    name: 'Sampath current',
    currency: 'LKR',
    bankCode: 'sampath',
    numberMasked: '100000000001',
    isSpendable: true,
    aliases: [
      { kind: 'account_number', value: '100000000001' },
      { kind: 'account_suffix', value: '0001' },
    ],
  },
  { kind: 'person', name: 'Ama Perera', aliases: [{ kind: 'payee_pattern', value: 'AMA PERERA' }] },
  { kind: 'person', name: 'Kamal Silva', aliases: [{ kind: 'payee_pattern', value: 'KAMAL SILVA' }] },
  { kind: 'person', name: 'Nimal Fernando', aliases: [{ kind: 'payee_pattern', value: 'NIMAL FERNANDO' }] },
];

/** Question kinds the seed answers with Nett's own best guess, so the demo shows saved rules. */
const ANSWERABLE = new Set(['categorize', 'transfer_or_spend']);
const ANSWER_COUNT = 4;

function seedActor(userId: string): Actor {
  return { type: 'system', userId, id: 'demo-seed', label: 'Demo seed' };
}

function byName(places: readonly AccountSummary[], name: string): string {
  const place = places.find((p) => p.name === name);
  if (place === undefined) throw new Error(`demo seed: place "${name}" not found`);
  return place.id;
}

const LKR = (minor: number): Money => ({ minor, currency: 'LKR' });

/** The plan, investments and goals of the demo, given the ids of its places. */
export function demoPlan(places: readonly AccountSummary[]): SetPlanInput[] {
  const combank = byName(places, 'ComBank savings');
  const sampath = byName(places, 'Sampath current');
  const people = ['Ama Perera', 'Kamal Silva', 'Nimal Fernando'].map((name) => byName(places, name));
  return [
    {
      section: 'income',
      name: 'ACME HOLDINGS PVT LTD',
      isSalary: true,
      payerPattern: 'ACME HOLDINGS',
      expectedDay: 25,
    },
    { section: 'savings', mode: 'percent', value: 1500, fromAccountId: combank, toAccountId: sampath },
    { section: 'reserved', amountMinor: LKR(4_000_000).minor },
    { section: 'cap', categoryId: byName(places, 'Eating out'), capMinor: LKR(2_500_000).minor },
    {
      section: 'project',
      project: { name: 'Home renovation', budgetMinor: LKR(30_000_000).minor, status: 'active' },
    },
    {
      section: 'shared_bill',
      template: {
        name: 'Family phone plan',
        matchPattern: 'SAMPLE TELCO',
        myCategoryId: byName(places, 'Phone & internet'),
        myWeight: 1,
        shares: people.map((personId) => ({ personId, weight: 1 })),
      },
    },
  ];
}

export function demoInvestments(): SetPlanInput[] {
  return [
    {
      section: 'holding',
      holding: { kind: 'mmf', name: 'Sample Money Market Fund', currency: 'LKR', unitsMicro: 2_820_000_000 },
    },
    {
      section: 'holding',
      holding: {
        kind: 'fixed_deposit',
        name: 'Sample Bank 6-month FD',
        currency: 'LKR',
        principalMinor: LKR(50_000_000).minor,
        rateBps: 950,
        startDate: '2026-09-15',
        maturityDate: '2027-03-15',
        reminderDays: 7,
      },
    },
  ];
}

/** What every seed step needs: where, as whom, when, and with which use-cases. */
interface Seeder {
  sql: Sql;
  userId: string;
  now: Date;
  uc: DemoUseCases;
}

async function step<T>(seeder: Seeder, fn: (ctx: Ctx, uc: DemoUseCases) => Promise<T>): Promise<T> {
  return withUser(seeder.sql, seedActor(seeder.userId), async (ctx) => fn(ctx, seeder.uc), {
    now: seeder.now,
  });
}

async function seedPlaces(seeder: Seeder): Promise<AccountSummary[]> {
  await step(seeder, async (ctx, uc) => {
    for (const place of DEMO_PLACES) {
      // oxlint-disable-next-line no-await-in-loop -- places are created in a stable order
      await uc.createAccount(ctx, place);
    }
  });
  return step(seeder, async (ctx, uc) => uc.listAccounts(ctx));
}

async function seedPlan(seeder: Seeder, places: AccountSummary[]): Promise<void> {
  await step(seeder, async (ctx, uc) => {
    for (const input of [...demoPlan(places), ...demoInvestments()]) {
      // oxlint-disable-next-line no-await-in-loop -- sections depend on earlier ones (holdings before prices)
      await uc.setPlan(ctx, input);
    }
    const holdings = await uc.getHoldings(ctx);
    const mmf = holdings.find((h) => h.name === 'Sample Money Market Fund');
    if (mmf !== undefined) {
      await uc.setPlan(ctx, {
        section: 'holding_price',
        holdingId: mmf.id,
        priceMicro: 35_456_700,
        asOf: '2026-11-28',
        source: 'manual',
      });
    }
    const sampath = byName(places, 'Sampath current');
    await uc.setPlan(ctx, {
      section: 'goal',
      goal: {
        name: 'Land in Kandy',
        targetMode: 'per_unit',
        unitLabel: 'perch',
        unitPriceMinor: LKR(150_000_000).minor,
        quantityMilli: 10_000,
        depositBps: 2000,
        fundingAccountIds: [sampath],
        targetDate: '2028-12-31',
      },
    });
    await uc.setPlan(ctx, {
      section: 'goal',
      goal: {
        name: 'Emergency fund',
        targetMode: 'fixed',
        targetMinor: LKR(60_000_000).minor,
        fundingHoldingIds: mmf === undefined ? [] : [mmf.id],
      },
    });
  });
}

async function seedMoney(
  seeder: Seeder,
  scenario: DemoScenario,
): Promise<Pick<DemoSeedSummary, 'sms' | 'imports'>> {
  const sms: Record<string, number> = {};
  for (const message of scenario.sms) {
    // oxlint-disable-next-line no-await-in-loop -- SMS arrive one at a time, in order
    const result = await step(seeder, async (ctx, uc) => uc.ingestSms(ctx, { ...message, via: 'seed' }));
    const key = result.detail?.outcome ?? result.status;
    sms[key] = (sms[key] ?? 0) + 1;
  }
  const imports: Record<string, number> = {};
  for (const file of scenario.statements) {
    // oxlint-disable-next-line no-await-in-loop -- statements are imported in order
    const result = await step(seeder, async (ctx, uc) => uc.importStatement(ctx, { ...file, via: 'seed' }));
    imports[result.status] = (imports[result.status] ?? 0) + 1;
  }
  return { sms, imports };
}

/** Answers a few open questions with Nett's best guess (saved as rules), like a user would. */
async function answerSome(seeder: Seeder): Promise<number> {
  const queue = await step(seeder, async (ctx, uc) => uc.getReviewQueue(ctx, { limit: 50 }));
  const picks = queue
    .filter((q) => ANSWERABLE.has(q.kind) && q.bestOptionId !== 'other')
    .slice(0, ANSWER_COUNT);
  let answered = 0;
  for (const question of picks) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- an answer can auto-resolve later picks
      await step(seeder, async (ctx, uc) =>
        uc.answerQuestion(ctx, {
          questionId: question.id,
          answer: { optionId: question.bestOptionId, saveAsRule: true },
        }),
      );
      answered += 1;
    } catch {
      // Already auto-resolved by an earlier answer's rule: that is the point of rules.
    }
  }
  return answered;
}

/** Loads the scenario into an empty demo workspace. */
export async function seedDemoWorkspace(
  sql: Sql,
  userId: string,
  scenario: DemoScenario,
  opts: { now?: Date; useCases?: DemoUseCases } = {},
): Promise<DemoSeedSummary> {
  const seeder: Seeder = { sql, userId, now: opts.now ?? new Date(), uc: opts.useCases ?? DEMO_USE_CASES };
  const places = await seedPlaces(seeder);
  await seedPlan(seeder, places);
  const money = await seedMoney(seeder, scenario);
  const answered = await answerSome(seeder);
  await step(seeder, async (ctx, uc) => uc.recordCashCount(ctx, { countedMinor: LKR(1_250_000).minor }));
  return { places: places.length, ...money, answered };
}

/** Wipes the demo workspace (refused unless it is one) and loads the scenario again. */
export async function resetDemoWorkspace(
  sql: Sql,
  userId: string,
  scenario: DemoScenario,
  opts: { now?: Date; useCases?: DemoUseCases } = {},
): Promise<DemoSeedSummary> {
  await wipeDemoOwner(sql, userId);
  return seedDemoWorkspace(sql, userId, scenario, opts);
}
