/**
 * The app-only read models (docs/ios/ARCHITECTURE.md §4.3), each composed from @nett/server
 * use-cases inside the caller's one transaction (so a screen is one consistent snapshot).
 */
import { INSTITUTIONS, institutionSupport } from '@nett/core/institutions.ts';
import type { InstitutionKind, InstitutionSupport } from '@nett/core/institutions.ts';
import { dateInZone } from '@nett/core/ledger/dates.ts';
import type { Ctx } from '@nett/server/db.ts';
import { NettError } from '@nett/server/errors.ts';
import { requireId } from '@nett/server/platform/validate.ts';
import { access, accounts, goals, planning, review, transactions } from '@nett/server';
import type {
  AccountSummary,
  DeviceView,
  GoalView,
  HoldingView,
  Page,
  PlanView,
  ReviewQueue,
  SafeToSpend,
  SpendingReport,
  TransactionListItem,
} from '@nett/server';
import { QUERY_LIMITS } from './limits.ts';

export interface HomeView {
  safeToSpend: SafeToSpend;
  accounts: AccountSummary[];
  queue: ReviewQueue;
  cycleSpending: SpendingReport | null;
  profile: { displayName: string | null; baseCurrency: string; timeZone: string; isDemo: boolean };
}

export interface AccountsView {
  accounts: AccountSummary[];
  categories: { id: string; name: string }[];
  incomeSources: { id: string; name: string }[];
  people: { id: string; name: string }[];
}

export interface AccountDetail {
  account: AccountSummary;
  recent: Page<TransactionListItem>;
}

export interface InstitutionView {
  code: string;
  name: string;
  shortCode: string;
  kind: InstitutionKind;
  aliases: string[];
  logo: string | null;
  support: InstitutionSupport;
}

export interface PlanScreen {
  plan: PlanView;
  safeToSpend: SafeToSpend;
  goals: GoalView[];
  holdings: HoldingView[];
}

export interface CreatedDevice {
  item: DeviceView;
  token: string;
}

/**
 * Spending by category for the cycle Safe to spend is counting, up to today (or the cycle's last
 * day, when it has ended). Null when there is no cycle yet (provisional).
 */
async function cycleSpending(ctx: Ctx, safe: SafeToSpend, timeZone: string): Promise<SpendingReport | null> {
  if (safe.cycle === null) return null;
  const today = dateInZone(ctx.now, timeZone);
  const { startsOn, endsOn } = safe.cycle;
  if (startsOn > today) return null;
  return planning.getSpending(ctx, {
    from: startsOn,
    ...(endsOn < today ? { to: endsOn } : {}),
    groupBy: 'category',
  });
}

/** GET /v1/home: everything the Home screen shows, in one read. */
export async function homeView(ctx: Ctx, queueLimit: number): Promise<HomeView> {
  const profile = await access.getProfile(ctx);
  const safeToSpend = await planning.getSafeToSpend(ctx);
  const balances = await accounts.getBalances(ctx);
  const queue = await review.getReviewQueue(ctx, { limit: queueLimit });
  return {
    safeToSpend,
    accounts: balances,
    queue,
    cycleSpending: await cycleSpending(ctx, safeToSpend, profile.timeZone),
    profile: {
      displayName: profile.displayName,
      baseCurrency: profile.baseCurrency,
      timeZone: profile.timeZone,
      isDemo: profile.isDemo,
    },
  };
}

/** GET /v1/accounts/:id: one money place and its most recent transactions. */
export async function accountDetail(ctx: Ctx, id: string): Promise<AccountDetail> {
  const accountId = requireId(id, 'account');
  const places = await accounts.getBalances(ctx);
  const account = places.find((a) => a.id === accountId);
  if (account === undefined) throw new NettError('not_found', 'account not found');
  const recent = await transactions.listTransactions(ctx, { accountId, limit: QUERY_LIMITS.accountRecent });
  return { account, recent };
}

/** GET /v1/institutions: every bank and wallet with what nett can read for it. */
export function institutionViews(): InstitutionView[] {
  return INSTITUTIONS.map((i) => ({
    code: i.code,
    name: i.name,
    shortCode: i.shortCode,
    kind: i.kind,
    aliases: [...i.aliases],
    logo: i.logo,
    support: institutionSupport(i.code),
  }));
}

/** GET /v1/plan: the plan with the numbers the Plan screen shows next to it. */
export async function planScreen(ctx: Ctx): Promise<PlanScreen> {
  const plan = await planning.getPlan(ctx);
  const safeToSpend = await planning.getSafeToSpend(ctx);
  const goalViews = await goals.getGoals(ctx);
  const holdings = await goals.getHoldings(ctx);
  return { plan, safeToSpend, goals: goalViews, holdings };
}
