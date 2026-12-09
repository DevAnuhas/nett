/** Owner: planning builder. Payday cycles, savings proposal, Safe to spend, caps, spending, plan. ARCHITECTURE.md §5.8 */
import {
  aggregateSpending,
  computeSafeToSpend,
  formatDayMonth,
  isIsoDate,
  monthStart,
  normalizePattern,
  spendableBalance,
  spendingMoneyAtStartOfDay,
} from '@nett/core/planning/index.ts';
import type { SpendingLine } from '@nett/core/planning/index.ts';
import type { Currency, Minor } from '@nett/core/types.ts';
import type { Ctx } from './db.ts';
import type { PlanView, SafeToSpend, SetPlanInput, SpendingQuery, SpendingReport } from './contracts.ts';
import { NettError } from './errors.ts';
import {
  anyCycleStarted,
  currentCycle,
  decideSavings,
  detectPaydays,
  savingsHeldBack,
} from './planning/cycles.ts';
import { applyPlanChange } from './planning/set-plan.ts';
import { billsForToday, cycleView, noPaydayView, spendingPlaces } from './planning/safe-to-spend.ts';
import { loadOwner, loadPlanSettings, toMinor, toMinorOrNull } from './planning/rows.ts';
import type { Owner } from './planning/rows.ts';
import { projectTotals, spendingRows, sumMinor, todaysSpending } from './planning/spending-sql.ts';
import type { SpendingRow } from './planning/spending-sql.ts';

const money = (minor: Minor, currency: Currency) => ({ minor, currency });

export async function getSafeToSpend(ctx: Ctx): Promise<SafeToSpend> {
  const [owner, plan] = await Promise.all([loadOwner(ctx), loadPlanSettings(ctx)]);
  const found = await currentCycle(ctx, owner.today, plan.defaultCycleDays);
  const currency = found?.cycle.income.currency ?? owner.baseCurrency;
  const { places, hasAccounts } = await spendingPlaces(ctx, currency);
  const spendableMinor = spendableBalance(places);
  if (!found) {
    const stale = await anyCycleStarted(ctx, owner.today);
    return noPaydayView({ state: 'no_payday', hasAccounts, stale }, { currency, spendableMinor });
  }
  const { cycle } = found;
  const rows = await spendingRows(ctx, {
    from: cycle.startsOn,
    to: owner.today,
    currency,
    includeProjects: false,
  });
  const spentMinor = sumMinor(rows);
  const todayRows = rows.filter((r) => r.date === owner.today);
  const spentTodayMinor = sumMinor(todayRows);
  const bills = await billsForToday(ctx, { cycle, today: owner.today, currency });
  // A bill paid today is among today's bills already: its transaction is not today's spending too,
  // and its whole outflow goes back on the balance side (D-129).
  const paidToday = new Set(bills.paidTodayIds);
  const todays = await todaysSpending(ctx, {
    placeIds: places.map((p) => p.id),
    on: owner.today,
    currency,
    billIds: bills.paidTodayIds,
  });
  const r = computeSafeToSpend({
    today: owner.today,
    cycle: {
      startsOn: cycle.startsOn,
      endsOn: cycle.endsOn,
      incomeMinor: cycle.income.minor,
      savingsMinor: savingsHeldBack(cycle),
      reservedMinor: plan.reservedMinor,
    },
    spentBeforeTodayMinor: spentMinor - spentTodayMinor,
    spentTodayMinor: sumMinor(todayRows.filter((row) => !paidToday.has(row.transactionId))),
    spendingMoneyMinor: spendingMoneyAtStartOfDay(places, todays),
    upcomingBillsMinor: bills.billsMinor,
    currency,
    hasAccounts,
    stalePayday: false,
  });
  // With a cycle the maths always gives a figure; the check only narrows the type.
  if (r.state === 'no_payday') return noPaydayView(r, { currency, spendableMinor });
  return cycleView(r, {
    currency,
    spendableMinor,
    cycle: { cycle, reservedMinor: plan.reservedMinor, spentMinor, spentTodayMinor },
  });
}

/** Default period: the current cycle (or the month so far without one), up to today. */
async function defaultPeriodStart(ctx: Ctx, owner: Owner): Promise<string> {
  const plan = await loadPlanSettings(ctx);
  const found = await currentCycle(ctx, owner.today, plan.defaultCycleDays);
  return found?.cycle.startsOn ?? monthStart(owner.today);
}

type GroupBy = NonNullable<SpendingQuery['groupBy']>;
const GROUP_BYS: readonly GroupBy[] = ['category', 'merchant', 'project', 'day'];

function groupLine(row: SpendingRow, groupBy: GroupBy): SpendingLine {
  const base = { transactionId: row.transactionId, amountMinor: row.amountMinor };
  if (groupBy === 'category') return { ...base, key: row.categoryId, label: row.categoryName };
  if (groupBy === 'day') return { ...base, key: row.date, label: formatDayMonth(row.date) };
  if (groupBy === 'project') {
    return { ...base, key: row.projectId ?? 'none', label: row.projectName ?? 'No project' };
  }
  const merchant = row.merchant ?? normalizePattern(row.description);
  return { ...base, key: merchant, label: merchant };
}

async function capsIn(ctx: Ctx, currency: Currency): Promise<Map<string, Minor>> {
  const rows = await ctx.tx<{ category_account_id: string; cap_minor: bigint }[]>`
    select category_account_id, cap_minor from nett.category_caps where currency = ${currency}`;
  return new Map(rows.map((r) => [r.category_account_id, toMinor(r.cap_minor)]));
}

function checkQuery(q: SpendingQuery): void {
  for (const [field, value] of [
    ['from', q.from],
    ['to', q.to],
  ] as const) {
    if (value !== undefined && !isIsoDate(value)) {
      throw new NettError('invalid_input', `${field} must be a YYYY-MM-DD date`);
    }
  }
  if (q.groupBy !== undefined && !GROUP_BYS.includes(q.groupBy)) {
    throw new NettError('invalid_input', `groupBy must be one of ${GROUP_BYS.join(', ')}`);
  }
  if (q.includeProjects !== undefined && typeof q.includeProjects !== 'boolean') {
    throw new NettError('invalid_input', 'includeProjects must be true or false');
  }
}

/**
 * Spending in the base currency, grouped. Personal view (default) leaves out project-tagged
 * spending; grouping by project always includes it (a project view without projects is empty).
 */
export async function getSpending(ctx: Ctx, q: SpendingQuery): Promise<SpendingReport> {
  checkQuery(q);
  const owner = await loadOwner(ctx);
  const to = q.to ?? owner.today;
  const from = q.from ?? (await defaultPeriodStart(ctx, owner));
  if (from > to) throw new NettError('invalid_input', 'from must not be after to');
  const groupBy = q.groupBy ?? 'category';
  const currency = owner.baseCurrency;
  const rows = await spendingRows(ctx, {
    from,
    to,
    currency,
    includeProjects: q.includeProjects === true || groupBy === 'project',
  });
  const caps = groupBy === 'category' ? await capsIn(ctx, currency) : new Map<string, Minor>();
  const report = aggregateSpending(
    rows.map((r) => groupLine(r, groupBy)),
    { caps, order: groupBy === 'day' ? 'key' : 'total' },
  );
  return {
    from,
    to,
    currency,
    total: money(report.totalMinor, currency),
    groups: report.groups.map((g) => ({
      key: g.key,
      label: g.label,
      total: money(g.totalMinor, currency),
      count: g.count,
      cap: g.capMinor === null ? null : money(g.capMinor, currency),
      capUsedBps: g.capUsedBps,
    })),
  };
}

interface ProfileView {
  account_id: string;
  name: string;
  is_salary: boolean;
  payer_pattern: string | null;
  expected_minor: bigint | null;
  expected_day: number | null;
}

interface SharedBillRow {
  id: string;
  name: string;
  match_pattern: string;
  account_id: string | null;
  my_category_account_id: string;
  my_weight: number;
  shares: { person_account_id?: string; personId?: string; weight: number }[];
  active: boolean;
  hit_count: number;
}

async function capsView(ctx: Ctx, owner: Owner, from: string): Promise<PlanView['caps']> {
  const caps = await ctx.tx<
    { category_account_id: string; name: string; cap_minor: bigint; currency: string }[]
  >`
    select c.category_account_id, a.name, c.cap_minor, c.currency
    from nett.category_caps c join nett.accounts a on a.id = c.category_account_id
    order by a.sort_order, a.name`;
  const currencies = [...new Set(caps.map((c) => c.currency))];
  const spent = new Map<string, Minor>();
  for (const currency of currencies) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- one query per cap currency (almost always one)
    const rows = await spendingRows(ctx, { from, to: owner.today, currency, includeProjects: false });
    for (const r of rows) {
      const key = `${currency}:${r.categoryId}`;
      spent.set(key, (spent.get(key) ?? 0) + r.amountMinor);
    }
  }
  return caps.map((c) => ({
    categoryId: c.category_account_id,
    name: c.name,
    cap: money(toMinor(c.cap_minor), c.currency),
    spent: money(spent.get(`${c.currency}:${c.category_account_id}`) ?? 0, c.currency),
  }));
}

export async function getPlan(ctx: Ctx): Promise<PlanView> {
  const owner = await loadOwner(ctx);
  const plan = await loadPlanSettings(ctx);
  const from = await defaultPeriodStart(ctx, owner);
  const profiles = await ctx.tx<ProfileView[]>`
    select p.account_id, a.name, p.is_salary, p.payer_pattern, p.expected_minor, p.expected_day
    from nett.income_profiles p join nett.accounts a on a.id = p.account_id
    order by a.name, p.account_id`;
  const bills = await ctx.tx<SharedBillRow[]>`
    select id, name, match_pattern, account_id, my_category_account_id, my_weight, shares, active, hit_count
    from nett.shared_bill_templates order by name, id`;
  const projects = await ctx.tx<
    { id: string; name: string; status: string; budget_minor: bigint | null; currency: string }[]
  >`
    select id, name, status, budget_minor, currency from nett.projects order by created_at, id`;
  const totals = await projectTotals(ctx);
  return {
    savings: {
      mode: plan.savingsMode,
      value: plan.savingsValue,
      fromAccountId: plan.savingsFromAccountId,
      toAccountId: plan.savingsToAccountId,
    },
    reserved: money(plan.reservedMinor, owner.baseCurrency),
    defaultCycleDays: plan.defaultCycleDays,
    incomeProfiles: profiles.map((p) => {
      const expected = toMinorOrNull(p.expected_minor);
      return {
        accountId: p.account_id,
        name: p.name,
        isSalary: p.is_salary,
        payerPattern: p.payer_pattern,
        expected: expected === null ? null : money(expected, owner.baseCurrency),
        expectedDay: p.expected_day,
      };
    }),
    caps: await capsView(ctx, owner, from),
    sharedBills: bills.map((b) => ({
      id: b.id,
      name: b.name,
      matchPattern: b.match_pattern,
      accountId: b.account_id,
      myCategoryId: b.my_category_account_id,
      myWeight: b.my_weight,
      shares: b.shares.map((s) => ({ personId: s.personId ?? s.person_account_id ?? '', weight: s.weight })),
      active: b.active,
      hitCount: b.hit_count,
    })),
    projects: projects.map((p) => {
      const budget = toMinorOrNull(p.budget_minor);
      return {
        id: p.id,
        name: p.name,
        status: p.status,
        budget: budget === null ? null : money(budget, p.currency),
        spent: money(totals.get(p.id) ?? 0, p.currency),
      };
    }),
  };
}

/** One entry point for every plan section (also the MCP set_plan tool). */
export async function setPlan(ctx: Ctx, input: SetPlanInput): Promise<PlanView> {
  await applyPlanChange(ctx, input);
  return getPlan(ctx);
}

/**
 * Hook: called by the engine (same DB transaction) after it creates or changes transactions.
 * Detects income landing -> opens a new pay cycle and proposes the savings transfer
 * (savings_transfer question). Must be idempotent and cheap.
 */
export async function onTransactionsPosted(
  ctx: Ctx,
  transactionIds: string[],
  opts: { notify?: boolean } = {},
): Promise<void> {
  await detectPaydays(ctx, transactionIds, opts);
}

/** The savings accounts' posting locks, which a savings answer takes before its question (D-070). */
export { lockSavingsPostings } from './planning/cycles.ts';

/**
 * Applies a payday savings decision (from answering a savings_transfer question, or set_plan
 * savings_decision). confirm: creates the estimated own-account transfer and marks the cycle
 * confirmed. skip: marks it skipped. Idempotent per cycle.
 */
export async function applySavingsDecision(
  ctx: Ctx,
  input: {
    cycleId: string;
    decision: 'confirm' | 'skip';
    amountMinor?: number;
    confirmNotDuplicate?: boolean;
  },
): Promise<{ transactionId: string | null }> {
  if (input.decision !== 'confirm' && input.decision !== 'skip') {
    throw new NettError('invalid_input', 'decision must be confirm or skip');
  }
  return decideSavings(ctx, input);
}
