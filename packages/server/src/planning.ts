/** Owner: planning builder. Payday cycles, savings proposal, Safe to spend, caps, spending, plan. ARCHITECTURE.md §5.8 */
import {
  aggregateSpending,
  computeSafeToSpend,
  explainSafeToSpend,
  formatDayMonth,
  isIsoDate,
  monthStart,
  normalizePattern,
  spendableBalance,
} from '@nett/core/planning/index.ts';
import type { SpendingLine } from '@nett/core/planning/index.ts';
import type { AccountKind, Currency, Minor } from '@nett/core/types.ts';
import type { Ctx } from './db.ts';
import type { PlanView, SafeToSpend, SetPlanInput, SpendingQuery, SpendingReport } from './contracts.ts';
import { NettError } from './errors.ts';
import {
  currentCycle,
  decideSavings,
  detectPaydays,
  lockSavingsPostings,
  savingsHeldBack,
} from './planning/cycles.ts';
import { applyPlanChange } from './planning/set-plan.ts';
import { placeSummaries } from './planning/places.ts';
import { loadOwner, loadPlanSettings, toMinor, toMinorOrNull } from './planning/rows.ts';
import type { Owner } from './planning/rows.ts';
import { projectTotals, spendingRows, sumMinor } from './planning/spending-sql.ts';
import type { SpendingRow } from './planning/spending-sql.ts';

const money = (minor: Minor, currency: Currency) => ({ minor, currency });

const SPENDABLE_KINDS: readonly AccountKind[] = ['bank', 'cash', 'wallet', 'credit_card'];

/**
 * Σ balances of spendable places minus what is owed on cards, in one currency. Reads the same place
 * summaries the UI shows, so "balance known" means one thing everywhere (places.ts).
 */
async function spendableIn(ctx: Ctx, currency: Currency): Promise<Minor> {
  const places = await placeSummaries(ctx, { kinds: SPENDABLE_KINDS, includeArchived: false });
  return spendableBalance(
    places
      .filter((p) => p.currency === currency)
      .map((p) => ({
        kind: p.kind,
        isSpendable: p.isSpendable,
        // Only bank accounts and cards carry verification; cash and wallets are what you count.
        balanceKnown: p.verification?.balanceKnown ?? true,
        balanceMinor: p.balances.find((b) => b.currency === currency)?.minor ?? 0,
      })),
  );
}

export async function getSafeToSpend(ctx: Ctx): Promise<SafeToSpend> {
  const [owner, plan] = await Promise.all([loadOwner(ctx), loadPlanSettings(ctx)]);
  const found = await currentCycle(ctx, owner.today, plan.defaultCycleDays);
  const currency = found?.cycle.income.currency ?? owner.baseCurrency;
  const spendable = await spendableIn(ctx, currency);
  if (!found) {
    const r = computeSafeToSpend({
      today: owner.today,
      cycle: null,
      spentBeforeTodayMinor: 0,
      spentTodayMinor: 0,
      spendableBalanceMinor: spendable,
    });
    return {
      today: money(r.todayMinor, currency),
      overBy: null,
      cycle: null,
      provisional: true,
      spendableBalance: money(spendable, currency),
      explanation: explainSafeToSpend(r, {
        currency,
        endsOn: null,
        overdue: false,
        spendableMinor: spendable,
      }),
    };
  }
  const { cycle, overdue } = found;
  const rows = await spendingRows(ctx, {
    from: cycle.startsOn,
    to: owner.today,
    currency,
    includeProjects: false,
  });
  const spentToday = sumMinor(rows.filter((r) => r.date === owner.today));
  const r = computeSafeToSpend({
    today: owner.today,
    cycle: {
      startsOn: cycle.startsOn,
      endsOn: cycle.endsOn,
      incomeMinor: cycle.income.minor,
      savingsMinor: savingsHeldBack(cycle),
      reservedMinor: plan.reservedMinor,
    },
    spentBeforeTodayMinor: sumMinor(rows) - spentToday,
    spentTodayMinor: spentToday,
    spendableBalanceMinor: spendable,
  });
  return {
    today: money(r.todayMinor, currency),
    overBy: r.overByMinor === null ? null : money(r.overByMinor, currency),
    cycle: {
      id: cycle.id,
      startsOn: cycle.startsOn,
      endsOn: cycle.endsOn,
      daysLeft: r.daysLeft ?? 1,
      income: cycle.income,
      savings: { proposed: money(cycle.savingsMinor, currency), status: cycle.savingsStatus },
      reserved: money(plan.reservedMinor, currency),
      spentPersonal: money(r.spentMinor ?? 0, currency),
      spentToday: money(spentToday, currency),
      remaining: money(r.remainingMinor ?? 0, currency),
    },
    provisional: false,
    spendableBalance: money(spendable, currency),
    explanation: explainSafeToSpend(r, {
      currency,
      endsOn: cycle.endsOn,
      overdue,
      spendableMinor: spendable,
    }),
  };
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

/**
 * Applies a payday savings decision (from answering a savings_transfer question, or set_plan
 * savings_decision). confirm: creates the estimated own-account transfer and marks the cycle
 * confirmed. skip: marks it skipped. Idempotent per cycle.
 */
/** The savings accounts' posting locks, which a savings answer takes before its question (D-070). */
export async function lockSavingsAccountsFirst(ctx: Ctx): Promise<void> {
  await lockSavingsPostings(ctx);
}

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
