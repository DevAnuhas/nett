/**
 * Plan editing from the web (parity with the iPhone app, owner 4 Dec: "Plan editing, web too"):
 * income profiles, goals, projects (with their status) and shared bills, each sent as the web's
 * Plan forms send it, through audited('web.set_plan') with RLS. Edits keep what they do not touch,
 * stay with their owner, and are audited, refusals included.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAccount } from '../../../src/accounts.ts';
import type { PlanView, SetPlanInput } from '../../../src/contracts.ts';
import { getGoals } from '../../../src/goals.ts';
import { DEFAULT_PLANNING_HOOKS, setPlanningHooks } from '../../../src/planning/hooks.ts';
import type { PlanningHooks } from '../../../src/planning/hooks.ts';
import { getPlan, setPlan } from '../../../src/planning.ts';
import { asUser, createTestUser, deleteTestUsers } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { asWeb, webAudit } from '../web-path.ts';
import { outcomes } from '../platform/outcomes.ts';
import { idByName, placeByName } from './fixtures.ts';

const NOW = new Date('2026-12-04T04:30:00.000Z');

/** What the web's Plan forms do: setPlan through audited('web.set_plan'), detail { section }. */
async function saveOnWeb(
  user: TestUser,
  input: SetPlanInput,
  actor?: { type: 'agent_token'; scope: 'read' },
) {
  return asWeb(
    user,
    { action: 'set_plan', detail: { section: input.section }, now: NOW, actor },
    async (ctx) => setPlan(ctx, input),
  );
}

function bill(plan: PlanView, id: string) {
  return plan.sharedBills.find((b) => b.id === id);
}

async function goalNamed(user: TestUser, name: string) {
  const goals = await asUser(user, async (ctx) => getGoals(ctx), { now: NOW });
  return goals.find((g) => g.name === name);
}

describe('plan editing from the web', () => {
  const users: TestUser[] = [];
  let previousHooks: PlanningHooks;

  async function owner(label: string): Promise<TestUser> {
    const user = await createTestUser(label);
    users.push(user);
    return user;
  }

  async function billWorkspace(label: string) {
    const user = await owner(label);
    return asUser(user, async (ctx) => {
      const bank = await createAccount(ctx, { kind: 'bank', name: 'Sample current', currency: 'LKR' });
      const ama = await createAccount(ctx, { kind: 'person', name: 'Sample Ama' });
      const kamal = await createAccount(ctx, { kind: 'person', name: 'Sample Kamal' });
      await setPlan(ctx, {
        section: 'shared_bill',
        template: {
          name: 'Home internet',
          matchPattern: 'SAMPLE TELCO',
          accountId: bank.id,
          myCategoryId: await placeByName(ctx, 'Eating out'),
          myWeight: 1,
          shares: [
            { personId: ama.id, weight: 1 },
            { personId: kamal.id, weight: 1 },
          ],
        },
      });
      const id = await idByName(ctx, 'shared_bill_templates', 'Home internet');
      await ctx.tx`update nett.shared_bill_templates set hit_count = 4 where id = ${id}`;
      return {
        user,
        bank: bank.id,
        ama: ama.id,
        kamal: kamal.id,
        id,
        groceries: await placeByName(ctx, 'Groceries'),
      };
    });
  }

  beforeAll(() => {
    // Shared bills go to the engine's real templates, whatever another file left installed.
    previousHooks = setPlanningHooks(DEFAULT_PLANNING_HOOKS);
  });

  afterAll(async () => {
    setPlanningHooks(previousHooks);
    await deleteTestUsers(...users);
  });

  it('adds an income source, then edits its profile in place: renamed, cleared fields null', async () => {
    const user = await owner('edit-income');
    await saveOnWeb(user, {
      section: 'income',
      name: 'Sample salary',
      isSalary: true,
      payerPattern: 'SAMPLE EMPLOYER',
      expectedMinor: 25_000_000,
      expectedDay: 25,
    });
    const accountId = await asUser(user, async (ctx) => placeByName(ctx, 'Sample salary'));
    const plan = await saveOnWeb(user, {
      section: 'income',
      accountId,
      name: 'Sample side work',
      isSalary: false,
      payerPattern: null,
      expectedMinor: null,
      expectedDay: null,
    });
    expect(plan.incomeProfiles).toStrictEqual([
      {
        accountId,
        name: 'Sample side work',
        isSalary: false,
        payerPattern: null,
        expected: null,
        expectedDay: null,
      },
    ]);
    const audit = await webAudit(user, 'set_plan');
    expect(audit.map((a) => [a.outcome, a.detail])).toStrictEqual([
      ['ok', { section: 'income' }],
      ['ok', { section: 'income' }],
    ]);
  });

  it('switches a per-unit goal to a fixed one and back; the units go, funding and the rest stay', async () => {
    const user = await owner('edit-goal');
    const savings = await asUser(user, async (ctx) =>
      createAccount(ctx, {
        kind: 'bank',
        name: 'Sample savings',
        currency: 'LKR',
        startingBalanceMinor: 5_000_000,
      }),
    );
    // Funding is set elsewhere (an agent); the web's goal form never sends it.
    await asUser(user, async (ctx) =>
      setPlan(ctx, {
        section: 'goal',
        goal: {
          name: 'Land',
          targetMode: 'per_unit',
          unitLabel: 'perch',
          unitPriceMinor: 150_000_000,
          quantityMilli: 2500,
          depositBps: 2500,
          targetDate: '2028-01-31',
          fundingAccountIds: [savings.id],
        },
      }),
    );
    const id = await asUser(user, async (ctx) => idByName(ctx, 'goals', 'Land'));
    await saveOnWeb(user, {
      section: 'goal',
      goal: {
        id,
        currency: 'LKR',
        name: 'Land in Kandy',
        targetMode: 'fixed',
        targetMinor: 400_000_000,
        depositBps: null,
        targetDate: null,
      },
    });
    const [fixed] = await asUser(user, async (ctx) => getGoals(ctx), { now: NOW });
    expect(fixed).toMatchObject({
      id,
      name: 'Land in Kandy',
      target: { minor: 400_000_000 },
      fullPrice: { minor: 400_000_000 },
      saved: { minor: 5_000_000 },
      unitLabel: null,
      unitPrice: null,
      quantityMilli: null,
      depositBps: null,
      targetDate: null,
    });
    await saveOnWeb(user, {
      section: 'goal',
      goal: {
        id,
        currency: 'LKR',
        name: 'Land in Kandy',
        targetMode: 'per_unit',
        unitLabel: 'perch',
        unitPriceMinor: 160_000_000,
        quantityMilli: 2000,
        depositBps: 2000,
        targetDate: '2029-06-30',
      },
    });
    const [perUnit] = await asUser(user, async (ctx) => getGoals(ctx), { now: NOW });
    expect(perUnit).toMatchObject({
      fullPrice: { minor: 320_000_000 },
      target: { minor: 64_000_000 },
      saved: { minor: 5_000_000 },
      unitLabel: 'perch',
      quantityMilli: 2000,
      depositBps: 2000,
      targetDate: '2029-06-30',
    });
  });

  describe('a fixed goal has no units, in every direction', () => {
    it('keeps a per-unit goal’s units when an edit leaves them out (an agent renaming it)', async () => {
      const user = await owner('goal-keep-units');
      await asUser(user, async (ctx) =>
        setPlan(ctx, {
          section: 'goal',
          goal: {
            name: 'Land',
            targetMode: 'per_unit',
            unitLabel: 'perch',
            unitPriceMinor: 150_000_000,
            quantityMilli: 2500,
          },
        }),
      );
      const id = await asUser(user, async (ctx) => idByName(ctx, 'goals', 'Land'));
      await asUser(user, async (ctx) =>
        setPlan(ctx, { section: 'goal', goal: { id, name: 'Land plot', targetMode: 'per_unit' } }),
      );
      await expect(goalNamed(user, 'Land plot')).resolves.toMatchObject({
        fullPrice: { minor: 375_000_000 },
        unitLabel: 'perch',
        unitPrice: { minor: 150_000_000 },
        quantityMilli: 2500,
      });
    });

    it('stores no units sent with a fixed goal', async () => {
      const user = await owner('goal-fixed-stray-units');
      await asUser(user, async (ctx) =>
        setPlan(ctx, {
          section: 'goal',
          goal: {
            name: 'Car',
            targetMode: 'fixed',
            targetMinor: 300_000_000,
            unitLabel: 'perch',
            unitPriceMinor: 150_000_000,
            quantityMilli: 2500,
          },
        }),
      );
      await expect(goalNamed(user, 'Car')).resolves.toMatchObject({
        fullPrice: { minor: 300_000_000 },
        unitLabel: null,
        unitPrice: null,
        quantityMilli: null,
      });
    });

    it('reads a fixed goal stored with units before the fix without them, so Edit opens it as fixed', async () => {
      const user = await owner('goal-legacy-units');
      await asUser(user, async (ctx) =>
        setPlan(ctx, {
          section: 'goal',
          goal: { name: 'Car', targetMode: 'fixed', targetMinor: 300_000_000 },
        }),
      );
      // A row as the code before this branch left it: a per-unit goal switched to fixed, or a fixed
      // goal an agent sent with units. Nothing clears these rows, and the web and the app take a goal
      // with a unit price and a quantity for a per-unit one: Edit opens it as 2.5 perch, and an
      // untouched Save makes its target Rs 3,750,000.00 instead of Rs 3,000,000.00.
      await asUser(
        user,
        async (ctx) => ctx.tx`
          update nett.goals set unit_label = 'perch', unit_price_minor = 150000000, quantity_milli = 2500
          where name = 'Car'`,
      );
      await expect(goalNamed(user, 'Car')).resolves.toMatchObject({
        fullPrice: { minor: 300_000_000 },
        unitLabel: null,
        unitPrice: null,
        quantityMilli: null,
      });
    });
  });

  it('edits a project’s name and budget and moves it through Done and Archived', async () => {
    const user = await owner('edit-project');
    await saveOnWeb(user, { section: 'project', project: { name: 'Roof', budgetMinor: 90_000_000 } });
    const id = await asUser(user, async (ctx) => idByName(ctx, 'projects', 'Roof'));
    const steps = [
      { status: 'done', budgetMinor: 90_000_000 },
      { status: 'archived', budgetMinor: 90_000_000 },
      { status: 'active', budgetMinor: null },
    ] as const;
    const seen: string[] = [];
    for (const step of steps) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- each edit follows the last, as a person would
      const plan = await saveOnWeb(user, {
        section: 'project',
        project: { id, name: 'Roof repair', ...step },
      });
      seen.push(plan.projects.map((p) => `${p.name}:${p.status}:${String(p.budget?.minor)}`).join(','));
    }
    expect(seen).toStrictEqual([
      'Roof repair:done:90000000',
      'Roof repair:archived:90000000',
      'Roof repair:active:undefined',
    ]);
  });

  describe('shared bills', () => {
    it('edits the split, the pattern and the category; resending the account and on-switch keeps them', async () => {
      const ws = await billWorkspace('edit-bill');
      const plan = await saveOnWeb(ws.user, {
        section: 'shared_bill',
        template: {
          id: ws.id,
          accountId: ws.bank,
          active: false,
          name: 'Home fibre',
          matchPattern: 'SAMPLE FIBRE',
          myCategoryId: ws.groceries,
          myWeight: 2,
          shares: [{ personId: ws.kamal, weight: 3 }],
        },
      });
      expect(bill(plan, ws.id)).toStrictEqual({
        id: ws.id,
        name: 'Home fibre',
        matchPattern: 'SAMPLE FIBRE',
        accountId: ws.bank,
        myCategoryId: ws.groceries,
        myWeight: 2,
        shares: [{ personId: ws.kamal, weight: 3 }],
        active: false,
        hitCount: 4,
      });
    });

    it('resets the paying account and the on-switch when an edit leaves them out (why the web resends them)', async () => {
      const ws = await billWorkspace('edit-bill-reset');
      await asUser(
        ws.user,
        async (ctx) => ctx.tx`update nett.shared_bill_templates set active = false where id = ${ws.id}`,
      );
      const plan = await saveOnWeb(ws.user, {
        section: 'shared_bill',
        template: {
          id: ws.id,
          name: 'Home internet',
          matchPattern: 'SAMPLE TELCO',
          myCategoryId: ws.groceries,
          myWeight: 1,
          shares: [{ personId: ws.ama, weight: 1 }],
        },
      });
      expect(bill(plan, ws.id)).toMatchObject({ accountId: null, active: true });
    });
  });

  it('refuses another owner’s rows by id, audits each refusal, and changes nothing of theirs', async () => {
    const mine = await owner('edit-iso-mine');
    const theirs = await owner('edit-iso-theirs');
    await saveOnWeb(mine, { section: 'income', name: 'Sample salary', isSalary: true });
    await saveOnWeb(mine, { section: 'project', project: { name: 'Roof', budgetMinor: null } });
    await saveOnWeb(mine, { section: 'goal', goal: { name: 'Car', targetMode: 'fixed', targetMinor: 100 } });
    const ids = await asUser(mine, async (ctx) => ({
      income: await placeByName(ctx, 'Sample salary'),
      project: await idByName(ctx, 'projects', 'Roof'),
      goal: await idByName(ctx, 'goals', 'Car'),
    }));
    const attempts: SetPlanInput[] = [
      { section: 'income', accountId: ids.income, name: 'Hijacked', isSalary: false },
      { section: 'project', project: { id: ids.project, name: 'Hijacked', status: 'archived' } },
      { section: 'goal', goal: { id: ids.goal, name: 'Hijacked', targetMode: 'fixed', targetMinor: 1 } },
    ];
    const results = await outcomes(attempts.map(async (input) => saveOnWeb(theirs, input)));
    expect(results).toStrictEqual(['not_found', 'not_found', 'not_found']);
    const audit = await webAudit(theirs, 'set_plan');
    expect(audit.map((a) => a.outcome)).toStrictEqual(['error', 'error', 'error']);
    expect(new Set(audit.map((a) => a.detail.error))).toStrictEqual(new Set(['not_found']));
    const plan = await asUser(mine, async (ctx) => getPlan(ctx));
    expect([plan.incomeProfiles[0]?.name, plan.projects[0]?.name, plan.projects[0]?.status]).toStrictEqual([
      'Sample salary',
      'Roof',
      'active',
    ]);
  });

  it('a read-only agent cannot edit a project; the attempt is audited as denied', async () => {
    const user = await owner('edit-readonly');
    await saveOnWeb(user, { section: 'project', project: { name: 'Roof', budgetMinor: null } });
    const id = await asUser(user, async (ctx) => idByName(ctx, 'projects', 'Roof'));
    await expect(
      saveOnWeb(
        user,
        { section: 'project', project: { id, name: 'Roof', status: 'done' } },
        { type: 'agent_token', scope: 'read' },
      ),
    ).rejects.toMatchObject({ code: '25006' });
    const audit = await webAudit(user, 'set_plan');
    expect(audit.map((a) => a.outcome)).toStrictEqual(['ok', 'denied']);
  });
});
