/**
 * The demo workspace (ARCHITECTURE.md §8.1): wiped and reloaded from the `demo-3-months` scenario
 * through the real use-cases, so the demo shows exactly what Nett does with real input. Used by
 * `bun run seed:demo` and by the nightly reset in the hourly tick. Runtime-agnostic.
 *
 * Each step runs in its own RLS-scoped transaction as a system actor, in the order a real user
 * would go: places, plan, investments and goals, then the bank SMS as they arrived, then the
 * statements, then the scenario's own answers to the questions Nett raised (saved as rules, so
 * repeats resolve themselves). Questions the scenario leaves open stay in the demo's queue.
 */
import type { QuestionAnswer } from '@nett/core/types.ts';
import type { AccountSummary, CreateAccountInput, QuestionCard, SetPlanInput } from '../contracts.ts';
import { withUser } from '../db.ts';
import type { Actor, Ctx, Sql } from '../db.ts';
import { wipeDemoOwner } from '../system.ts';
import { DEMO_USE_CASES } from './demo-use-cases.ts';
import type { DemoUseCases } from './demo-use-cases.ts';

export type { DemoUseCases } from './demo-use-cases.ts';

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

/** How the scenario answers a question, by place names (scenarios/README.md `answer`). */
export type ScenarioAnswer =
  | { type: 'categorize' | 'category_transfer'; category: string }
  | { type: 'split'; category: string; people: string[] }
  | { type: 'person'; person: string }
  | { type: 'income'; source: string }
  | { type: 'investment'; place: string }
  | { type: 'other' };

export interface DemoAnswer {
  /** Purchase / posting date of the subject, YYYY-MM-DD. */
  date: string;
  /** Signed amount on the bank account, minor units. */
  amountMinor: number;
  /** Merchant or counterparty as the bank printed it (normalised, upper case). */
  name: string;
  answer: ScenarioAnswer;
}

export interface DemoScenario {
  /** Bank SMS in the order the phone received them. */
  sms: DemoSms[];
  /** Statement exports in the order the user would import them. */
  statements: DemoStatement[];
  /** Answers to apply after the replay; questions without one stay open. */
  answers: DemoAnswer[];
}

export interface DemoSeedSummary {
  places: number;
  sms: Record<string, number>;
  imports: Record<string, number>;
  answered: number;
  open: number;
}

const DEMO_PEOPLE = ['Ama Perera', 'Kamal Silva', 'Nimal Fernando'] as const;

/** The scenario's synthetic accounts, people and investment places (scenarios expected.json). */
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
    name: 'Sampath savings',
    currency: 'LKR',
    bankCode: 'sampath',
    numberMasked: '100000000001',
    isSpendable: true,
    aliases: [
      { kind: 'account_number', value: '100000000001' },
      { kind: 'account_suffix', value: '0001' },
    ],
  },
  { kind: 'investment', name: 'Sample Capital MMF', currency: 'LKR' },
  { kind: 'investment', name: 'ComBank fixed deposit', currency: 'LKR' },
  ...DEMO_PEOPLE.map((name): CreateAccountInput => ({
    kind: 'person',
    name,
    aliases: [{ kind: 'payee_pattern', value: name.toUpperCase() }],
  })),
];

const MAX_ANSWER_ROUNDS = 200;

/** Places the demo user "has" (not categories): what the seed summary counts. */
const OWN_PLACE_KINDS = new Set(['bank', 'credit_card', 'cash', 'wallet', 'investment', 'person', 'income']);

function seedActor(userId: string): Actor {
  return { type: 'system', userId, id: 'demo-seed', label: 'Demo seed' };
}

/** Place id by name, case-insensitive (scenario files print some names in upper case). */
function placeId(places: readonly AccountSummary[], name: string): string {
  const wanted = name.toLowerCase();
  const place = places.find((p) => p.name.toLowerCase() === wanted && !p.archived);
  if (place === undefined) throw new Error(`demo seed: place "${name}" not found`);
  return place.id;
}

/** The plan, investments and goals of the demo, given the ids of its places. */
export function demoPlan(places: readonly AccountSummary[]): SetPlanInput[] {
  const combank = placeId(places, 'ComBank savings');
  const sampath = placeId(places, 'Sampath savings');
  return [
    {
      section: 'income',
      name: 'Salary',
      isSalary: true,
      payerPattern: 'ACME HOLDINGS',
      expectedMinor: 26_500_000,
      expectedDay: 25,
    },
    { section: 'savings', mode: 'percent', value: 1500, fromAccountId: combank, toAccountId: sampath },
    { section: 'reserved', amountMinor: 4_000_000 },
    { section: 'cap', categoryId: placeId(places, 'Eating out'), capMinor: 2_500_000 },
    { section: 'project', project: { name: 'Home renovation', budgetMinor: 30_000_000, status: 'active' } },
    {
      section: 'shared_bill',
      template: {
        name: 'Family phone plan',
        matchPattern: 'SAMPLE TELCO',
        myCategoryId: placeId(places, 'Phone & internet'),
        myWeight: 1,
        shares: DEMO_PEOPLE.map((person) => ({ personId: placeId(places, person), weight: 1 })),
      },
    },
    {
      section: 'holding',
      holding: {
        kind: 'mmf',
        accountId: placeId(places, 'Sample Capital MMF'),
        name: 'Sample Capital MMF',
        unitsMicro: 4_261_363_636,
      },
    },
    {
      section: 'holding',
      holding: {
        kind: 'fixed_deposit',
        accountId: placeId(places, 'ComBank fixed deposit'),
        name: 'ComBank fixed deposit',
        principalMinor: 100_000_000,
        rateBps: 950,
        startDate: '2026-10-06',
        maturityDate: '2027-04-06',
        reminderDays: 7,
      },
    },
    {
      section: 'goal',
      goal: {
        name: 'Land in Kandy',
        targetMode: 'per_unit',
        unitLabel: 'perch',
        unitPriceMinor: 150_000_000,
        quantityMilli: 10_000,
        depositBps: 2000,
        fundingAccountIds: [sampath],
        targetDate: '2028-12-31',
      },
    },
  ];
}

/** A scenario answer as a Nett answer (saved as a rule), or null when it has no custom equivalent. */
export function toQuestionAnswer(
  answer: ScenarioAnswer,
  places: readonly AccountSummary[],
): QuestionAnswer | null {
  if (answer.type === 'categorize' || answer.type === 'category_transfer') {
    return { custom: { type: 'categorize', categoryId: placeId(places, answer.category) }, saveAsRule: true };
  }
  if (answer.type === 'split') {
    const shares = answer.people.map((person) => ({ personId: placeId(places, person), weight: 1 }));
    return {
      custom: { type: 'split', categoryId: placeId(places, answer.category), myWeight: 1, shares },
      saveAsRule: true,
    };
  }
  if (answer.type === 'person') {
    return { custom: { type: 'person', personId: placeId(places, answer.person) }, saveAsRule: true };
  }
  if (answer.type === 'income') {
    return { custom: { type: 'income', incomeAccountId: placeId(places, answer.source) }, saveAsRule: true };
  }
  if (answer.type === 'investment') {
    return { custom: { type: 'transfer', toAccountId: placeId(places, answer.place) }, saveAsRule: true };
  }
  return null;
}

const DAY_MS = 86_400_000;
/** FX estimates are replaced by the posted amount; the engine matches them within 5 %. */
const FX_TOLERANCE_BPS = 500;

export interface AnswerMatch {
  plan: DemoAnswer;
  /**
   * False when only amount and date matched (the description is generic, e.g. an SMS credit "at
   * DIGITAL BANKING DIVISION"): a rule on that description would misfile other payments.
   */
  saveAsRule: boolean;
}

function withinDays(a: string, b: string, days: number): boolean {
  return Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) <= days * DAY_MS;
}

function amountMatches(plan: DemoAnswer, minor: number, isFx: boolean): boolean {
  if (plan.amountMinor === minor) return true;
  if (!isFx || Math.sign(plan.amountMinor) !== Math.sign(minor)) return false;
  return Math.abs(plan.amountMinor - minor) * 10_000 <= Math.abs(plan.amountMinor) * FX_TOLERANCE_BPS;
}

/** Either name contains the other (bank descriptions add or drop suffixes like "/UNITS"). */
function nameMatches(plan: DemoAnswer, merchant: string | null, description: string): boolean {
  const name = plan.name.toUpperCase();
  const text = `${merchant ?? ''} ${description}`.toUpperCase();
  const core = (merchant ?? description).trim().toUpperCase();
  return text.includes(name) || (core.length >= 4 && name.includes(core));
}

/**
 * The scenario answer for a question: same name and amount (FX within 5 %), on the same date or
 * within 3 days; failing that, the one answer with the same amount within 3 days, if exactly one.
 */
export function matchAnswer(question: QuestionCard, answers: readonly DemoAnswer[]): AnswerMatch | null {
  const txn = question.transaction;
  if (txn === null) return null;
  const isFx = txn.original !== null;
  const near = answers.filter(
    (a) => amountMatches(a, txn.amount.minor, isFx) && withinDays(a.date, txn.purchaseDate, 3),
  );
  const named = near.filter((a) => nameMatches(a, txn.merchant, txn.description));
  const best = named.find((a) => a.date === txn.purchaseDate) ?? named[0];
  if (best !== undefined) return { plan: best, saveAsRule: true };
  const [only, ...more] = near;
  return only !== undefined && more.length === 0 ? { plan: only, saveAsRule: false } : null;
}

/** The scenario answer for a question (see matchAnswer). */
export function answerFor(question: QuestionCard, answers: readonly DemoAnswer[]): DemoAnswer | null {
  return matchAnswer(question, answers)?.plan ?? null;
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
  await step(seeder, async (ctx, uc) => {
    const places = await uc.listAccounts(ctx);
    for (const input of demoPlan(places)) {
      // oxlint-disable-next-line no-await-in-loop -- sections depend on earlier ones (holdings before prices)
      await uc.setPlan(ctx, input);
    }
    const holdings = await uc.getHoldings(ctx);
    const mmf = holdings.find((h) => h.name === 'Sample Capital MMF');
    if (mmf === undefined) throw new Error('demo seed: MMF holding missing');
    await uc.setPlan(ctx, {
      section: 'holding_price',
      holdingId: mmf.id,
      priceMicro: 35_900_000,
      asOf: '2026-11-28',
      source: 'manual',
    });
    await uc.setPlan(ctx, {
      section: 'goal',
      goal: {
        name: 'Emergency fund',
        targetMode: 'fixed',
        targetMinor: 60_000_000,
        fundingHoldingIds: [mmf.id],
      },
    });
  });
  return step(seeder, async (ctx, uc) => uc.listAccounts(ctx));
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

/**
 * Applies the scenario's answers one question at a time: each saved rule can auto-resolve other
 * open questions, so the queue is read again after every answer. Returns [answered, still open].
 */
async function applyAnswers(
  seeder: Seeder,
  scenario: DemoScenario,
  places: AccountSummary[],
): Promise<[number, number]> {
  const tried = new Set<string>();
  let answered = 0;
  for (let round = 0; round < MAX_ANSWER_ROUNDS; round += 1) {
    // oxlint-disable-next-line no-await-in-loop -- each round depends on the answers before it
    const queue = await step(seeder, async (ctx, uc) => uc.getReviewQueue(ctx, { limit: 50 }));
    const next = queue.find((q) => !tried.has(q.id) && matchAnswer(q, scenario.answers) !== null);
    if (next === undefined) return [answered, queue.length];
    tried.add(next.id);
    const match = matchAnswer(next, scenario.answers);
    const mapped = match === null ? null : toQuestionAnswer(match.plan.answer, places);
    if (match === null || mapped === null) continue;
    const answer: QuestionAnswer = { ...mapped, saveAsRule: match.saveAsRule };
    try {
      // oxlint-disable-next-line no-await-in-loop -- see above
      await step(seeder, async (ctx, uc) => uc.answerQuestion(ctx, { questionId: next.id, answer }));
      answered += 1;
    } catch {
      // Resolved meanwhile (a rule from an earlier answer): that is what rules are for.
    }
  }
  const left = await step(seeder, async (ctx, uc) => uc.getReviewQueue(ctx, { limit: 50 }));
  return [answered, left.length];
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
  const money = await seedMoney(seeder, scenario);
  const [answered, open] = await applyAnswers(seeder, scenario, places);
  await step(seeder, async (ctx, uc) => uc.recordCashCount(ctx, { countedMinor: 1_250_000 }));
  const own = places.filter((p) => p.systemRole === null && OWN_PLACE_KINDS.has(p.kind));
  return { places: own.length, ...money, answered, open };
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
