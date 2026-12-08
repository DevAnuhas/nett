/**
 * A rich synthetic ledger for the app API tests and contract fixtures: the generated scenario
 * two-bank-nov-2026 (ComBank + Sampath, 24 SMS, both November statements reconciled, people with
 * payee aliases; packages/core/test/fixtures/scenarios) replayed through the real use-cases, then a
 * plan with a cap, a goal and a holding, a typed rule, a device and a cash count. Everything is
 * invented (docs/bank-formats.md style).
 */
import { access, accounts, entries, planning, review } from '@nett/server';
import { AI_DISCLOSURE_VERSION } from '@nett/core/ai-disclosure.ts';
import { one } from '@nett/server/db.ts';
import type { Ctx } from '@nett/server/db.ts';
import { acceptanceAnswer, NOW, scriptedModel, seedWorld } from '../../../server/test/db/ai/proposal-kit.ts';
import type { World } from '../../../server/test/db/ai/proposal-kit.ts';
import { asUser, createTestUser } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { seedRecurringDecision } from '../../../server/test/support/recurring-fixture.ts';
import { replay, scenarioLedger } from '../../../server/test/db/engine/scenario-kit.ts';
import type { Ledger } from '../../../server/test/db/engine/scenario-kit.ts';

/** When the seed's own writes happen: after the November statements, before the API calls. */
export const SEED_NOW = new Date('2026-12-01T09:00:00+05:30');
/** Where the API clock starts for seeded users (ticking a minute per request from here). */
export const API_START = new Date('2026-12-01T10:00:00+05:30');

/** A consented user with the synthetic Sample Hosting bill and scripted answers. */
export async function seedAiUser(
  user: TestUser,
  opts: { followUp?: boolean } = {},
): Promise<{ world: World; start: Date } & ReturnType<typeof scriptedModel>> {
  const world = await asUser(
    user,
    async (ctx) => {
      await access.updateProfile(ctx, { aiConsent: { version: AI_DISCLOSURE_VERSION } });
      return seedWorld(ctx);
    },
    { now: NOW },
  );
  const model = scriptedModel((request) => {
    const answer = acceptanceAnswer(request);
    if (opts.followUp === true && request.followUps.length === 0) {
      return { ...answer, follow_up_question: 'Was the last share paid in cash?' };
    }
    return answer;
  });
  return { world, start: NOW, ...model };
}

export interface Seeded extends Ledger {
  /** Named ids (and other values) the tests and fixtures refer to, e.g. 'category:groceries'. */
  refs: Record<string, string>;
}

export async function seedContractOwner(): Promise<Seeded> {
  const owner = await seedRichUser('app-contract');
  await seedRecurringDecision(owner.user);
  return owner;
}

async function idOf(query: Promise<readonly { id: string }[]>, what: string): Promise<string> {
  return one(await query, what).id;
}

async function category(ctx: Ctx, name: string): Promise<string> {
  return idOf(
    ctx.tx<{ id: string }[]>`select id from nett.accounts where kind = 'expense' and name = ${name}`,
    name,
  );
}

async function systemPlace(ctx: Ctx, role: string): Promise<string> {
  return idOf(ctx.tx<{ id: string }[]>`select id from nett.accounts where system_role = ${role}`, role);
}

/** Files the 25 Nov salary as Salary income, which starts the pay cycle Safe to spend counts. */
async function fileSalary(ctx: Ctx): Promise<string> {
  const salary = await idOf(
    ctx.tx<{ id: string }[]>`select id from nett.accounts where kind = 'income' and name = 'Salary'`,
    'Salary',
  );
  const question = await idOf(
    ctx.tx<{ id: string }[]>`
      select q.id from nett.questions q
      join nett.ledger_lines l on l.transaction_id = q.transaction_id
      where q.status = 'open' and q.kind = 'transfer_or_spend' and l.amount_minor = 25000000`,
    'salary question',
  );
  await review.answerQuestion(ctx, {
    questionId: question,
    answer: { custom: { type: 'income', incomeAccountId: salary } },
  });
  return salary;
}

/** Plan, goal, holding, rule, device and a cash count on top of the replayed scenario. */
async function extras(ctx: Ctx, ledger: Ledger): Promise<Record<string, string>> {
  const salary = await fileSalary(ctx);
  const groceries = await category(ctx, 'Groceries');
  const eatingOut = await category(ctx, 'Eating out');
  const transport = await category(ctx, 'Transport');
  const cash = await systemPlace(ctx, 'cash_wallet');
  await planning.setPlan(ctx, { section: 'reserved', amountMinor: 1_500_000 });
  await planning.setPlan(ctx, { section: 'cap', categoryId: groceries, capMinor: 4_000_000 });
  await planning.setPlan(ctx, {
    section: 'savings',
    mode: 'fixed',
    value: 2_000_000,
    fromAccountId: ledger.combank,
    toAccountId: ledger.sampath,
  });
  await planning.setPlan(ctx, {
    section: 'goal',
    goal: { name: 'Sample laptop', targetMode: 'fixed', targetMinor: 45_000_000, currency: 'LKR' },
  });
  await planning.setPlan(ctx, {
    section: 'holding',
    holding: {
      kind: 'manual_asset',
      name: 'Sample gold coin',
      currency: 'LKR',
      manualValueMinor: 12_500_000,
      valuedOn: '2026-11-30',
    },
  });
  const rule = await review.addRule(ctx, {
    matchField: 'merchant',
    matchOp: 'equals',
    pattern: 'SAMPLE RIDES',
    action: { type: 'categorize', categoryId: transport },
    createdVia: 'manual',
  });
  const device = await access.createDevice(ctx, 'Sample iPhone');
  const grant = await access.upsertOAuthGrant(ctx, {
    clientId: `sample-agent-${ctx.userId.slice(0, 8)}`,
    clientName: 'Sample agent app',
    scope: 'read',
  });
  const count = await entries.recordCashCount(ctx, { countedMinor: 450_000, accountId: cash });
  const wallet = await accounts.createAccount(ctx, {
    kind: 'wallet',
    name: 'Sample wallet',
    currency: 'LKR',
    bankCode: 'paypal',
    startingBalanceMinor: 1_000_000,
  });
  return {
    'income:salary': salary,
    'category:groceries': groceries,
    'category:eating-out': eatingOut,
    'category:transport': transport,
    'account:cash': cash,
    'account:wallet': wallet.id,
    'rule:rides': rule.id,
    'device:seed': device.item.id,
    'grant:seed': grant.id,
    'cash-count:seed': count.countId,
  };
}

/** The scenario user with every extra, and the refs the steps use. */
export async function seedRichUser(label: string): Promise<Seeded> {
  const ledger = await scenarioLedger(label);
  // A salary profile before the SMS arrive, so the 25 Nov salary starts a pay cycle (Safe to spend
  // then counts a cycle and Home shows the cycle's spending).
  await asUser(
    ledger.user,
    async (ctx) =>
      planning.setPlan(ctx, {
        section: 'income',
        name: 'Salary',
        isSalary: true,
        payerPattern: 'ACME HOLDINGS',
        expectedDay: 25,
      }),
    { now: new Date('2026-11-01T09:00:00+05:30') },
  );
  await replay(ledger, 'two-bank-nov-2026');
  const more = await asUser(ledger.user, async (ctx) => extras(ctx, ledger), { now: SEED_NOW });
  return {
    ...ledger,
    refs: {
      'account:combank': ledger.combank,
      'account:sampath': ledger.sampath,
      'person:ama': ledger.people['Ama Perera'] ?? '',
      'person:kamal': ledger.people['Kamal Silva'] ?? '',
      'person:nimal': ledger.people['Nimal Fernando'] ?? '',
      ...more,
    },
  };
}

/**
 * A light ledger for tests that need places but no history: ComBank (account and card aliases),
 * Ama and Kamal (payee aliases), a wallet holding Rs 10,000.00, a device and the bootstrap
 * categories. Same ref names as seedRichUser where they exist.
 */
export async function seedLightUser(label: string): Promise<Seeded> {
  const user = await createTestUser(label);
  const refs = await asUser(
    user,
    async (ctx) => {
      const combank = await accounts.createAccount(ctx, {
        kind: 'bank',
        name: 'ComBank savings',
        currency: 'LKR',
        bankCode: 'combank',
        aliases: [
          { kind: 'account_number', value: '8000000001' },
          { kind: 'card_last4', value: '1234' },
        ],
      });
      const ama = await accounts.createAccount(ctx, {
        kind: 'person',
        name: 'Ama Perera',
        aliases: [{ kind: 'payee_pattern', value: 'AMA PERERA' }],
      });
      const kamal = await accounts.createAccount(ctx, {
        kind: 'person',
        name: 'Kamal Silva',
        aliases: [{ kind: 'payee_pattern', value: 'KAMAL SILVA' }],
      });
      const wallet = await accounts.createAccount(ctx, {
        kind: 'wallet',
        name: 'Sample wallet',
        currency: 'LKR',
        bankCode: 'paypal',
        startingBalanceMinor: 1_000_000,
      });
      const device = await access.createDevice(ctx, 'Sample iPhone');
      return {
        'account:combank': combank.id,
        'account:wallet': wallet.id,
        'account:cash': await systemPlace(ctx, 'cash_wallet'),
        'person:ama': ama.id,
        'person:kamal': kamal.id,
        'category:groceries': await category(ctx, 'Groceries'),
        'category:eating-out': await category(ctx, 'Eating out'),
        'device:seed': device.item.id,
      };
    },
    { now: SEED_NOW },
  );
  return { user, combank: refs['account:combank'], sampath: '', people: {}, refs };
}
