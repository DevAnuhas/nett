/**
 * The app-only read models (docs/ios/ARCHITECTURE.md §4.3), each composed from @nett/server
 * use-cases inside the caller's one transaction (so a screen is one consistent snapshot).
 */
import { INSTITUTIONS, institutionSupport } from '@nett/core/institutions.ts';
import type { Institution, InstitutionKind, InstitutionSupport } from '@nett/core/institutions.ts';
import { dateInZone } from '@nett/core/ledger/dates.ts';
import { truncateToWholeMajor } from '@nett/core/money.ts';
import { truncDiv } from '@nett/core/planning/safe-to-spend.ts';
import type { AccountKind, SystemRole } from '@nett/core/types.ts';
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
  ProfileView,
  AiProfileFields,
  QuestionAiFields,
  QuestionCard,
  QuestionCardBase,
  QuestionGroup,
  ReviewQueue,
  SafeToSpend,
  SpendingReport,
  TransactionListItem,
} from '@nett/server';
import { QUERY_LIMITS } from './limits.ts';

/** The frozen /v1/me body for clients without the AI settings capability. */
export function profileWithoutAi(profile: ProfileView): Omit<ProfileView, keyof AiProfileFields> {
  const {
    aiEnabled: _aiEnabled,
    aiConsent: _aiConsent,
    aiConsented: _aiConsented,
    aiDisclosureVersion: _aiDisclosureVersion,
    ...rest
  } = profile;
  return rest;
}

/**
 * A question card without the AI fields (`provenance`, `preselectedOptionId`, `proposal`), until
 * the iPhone side's AI wrapper adds them to its models and fixtures and turns them on here, as
 * profileWithoutAi does for /v1/me (docs/ai.md §10.1, D-121, D-122).
 */
export function cardWithoutAi(card: QuestionCard): QuestionCardBase {
  const { provenance: _p, preselectedOptionId: _o, proposal: _m, ...rest } = card satisfies QuestionAiFields;
  return rest;
}

/** Keep the existing app queue wire until its AI wrapper is released. */
export function queueWithoutAi(queue: ReviewQueue): AppReviewQueue {
  return {
    ...queue,
    groups: queue.groups.map(({ ai: _ai, ...group }) => group),
    singles: queue.singles.map((card) => cardWithoutAi(card)),
  };
}

/** Safe to spend as installed iPhone builds decode it: without the fields D-129 added. */
export type AppSafeToSpend = Omit<SafeToSpend, 'state' | 'upcomingBills'>;

/** The days installed builds say the figure is shared over before a payday ("Shared over 30 days…"). */
const INSTALLED_NO_PAYDAY_DAYS = 30;

/**
 * The Safe to spend wire installed iPhone builds decode (D-129), until the iPhone side reads
 * `state` and `upcomingBills` and turns them on here (with new fixtures), as profileWithoutAi does
 * for /v1/me. Before a payday the server sends no figure (today is zero), but an installed build
 * cannot hide it: it would show "Rs 0.00" over "Rs 30,000 to spend · no payday yet". So this keeps
 * the figure those builds already explain ("Shared over 30 days until Nett sees a payday"), from
 * the spending-money accounts only, in whole units like every Safe to spend figure. Remove it once
 * the minimum supported build reads `state`.
 */
export function safeToSpendForInstalledApp(safe: SafeToSpend): AppSafeToSpend {
  const { state, upcomingBills: _bills, ...legacy } = safe;
  if (state !== 'no_payday') return legacy;
  const balance = legacy.spendableBalance;
  const share = truncDiv(Math.max(0, balance.minor), INSTALLED_NO_PAYDAY_DAYS);
  return { ...legacy, today: truncateToWholeMajor({ minor: share, currency: balance.currency }) };
}

/** The queue as the app API sends it until the iPhone side's AI wrapper. */
export type AppReviewQueue = Omit<ReviewQueue, 'groups' | 'singles'> & {
  groups: Omit<QuestionGroup, 'ai'>[];
  singles: QuestionCardBase[];
};

export interface HomeView {
  safeToSpend: AppSafeToSpend;
  accounts: AccountSummary[];
  /** goals.getHoldings: Home shows investment places at their value, as Plan does (D-038). */
  holdings: HoldingView[];
  queue: AppReviewQueue;
  cycleSpending: SpendingReport | null;
  profile: { displayName: string | null; baseCurrency: string; timeZone: string; isDemo: boolean };
}

/**
 * A category, income source or person as MCP get_balances lists it, plus its system role (app
 * only): the app hides `uncategorised`, `unidentified` and `cash_untracked` from pickers, as the
 * web does (apps/web/src/lib/data/picker.ts).
 */
export interface NamedPlace {
  id: string;
  name: string;
  systemRole: SystemRole | null;
}

export interface NamedPlaces {
  categories: NamedPlace[];
  incomeSources: NamedPlace[];
  people: NamedPlace[];
}

export interface AccountsView extends NamedPlaces {
  accounts: AccountSummary[];
}

export interface AccountDetail {
  account: AccountSummary;
  recent: Page<TransactionListItem>;
}

/**
 * One catalog row (D-050, D-130). Installed iPhone builds decode all seven fields, so none is ever
 * removed or renamed; new rows (the `card` kind) only ever go after the rows they know.
 */
export interface InstitutionView {
  code: string;
  name: string;
  shortCode: string;
  /** 'bank' | 'card' | 'wallet'. Installed builds decode it openly and list only banks and wallets. */
  kind: InstitutionKind;
  aliases: string[];
  logo: string | null;
  /** Deprecated (D-130): neither app shows it any more. Still sent, unchanged, for installed builds. */
  support: InstitutionSupport;
  /** The bank's verified SMS sender ids (D-132). Absent when it lists none: every row today. */
  smsSenders?: string[];
}

export interface PlanScreen {
  plan: PlanView;
  safeToSpend: AppSafeToSpend;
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
async function cycleSpending(
  ctx: Ctx,
  safe: AppSafeToSpend,
  timeZone: string,
): Promise<SpendingReport | null> {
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
  const safeToSpend = safeToSpendForInstalledApp(await planning.getSafeToSpend(ctx));
  const balances = await accounts.getBalances(ctx);
  const holdings = await goals.getHoldings(ctx);
  const queue = await review.getReviewQueue(ctx, { limit: queueLimit });
  return {
    safeToSpend,
    accounts: balances,
    holdings,
    queue: queueWithoutAi(queue),
    cycleSpending: await cycleSpending(ctx, safeToSpend, profile.timeZone),
    profile: {
      displayName: profile.displayName,
      baseCurrency: profile.baseCurrency,
      timeZone: profile.timeZone,
      isDemo: profile.isDemo,
    },
  };
}

/** The places MCP get_balances names, by list; archived ones dropped, order kept. Pure. */
export function namedPlaces(places: readonly AccountSummary[]): NamedPlaces {
  const of = (kind: AccountKind): NamedPlace[] =>
    places
      .filter((p) => p.kind === kind && !p.archived)
      .map((p) => ({ id: p.id, name: p.name, systemRole: p.systemRole }));
  return { categories: of('expense'), incomeSources: of('income'), people: of('person') };
}

/**
 * GET /v1/accounts: MCP get_balances (the same use-cases, filter and order; reads.test.ts checks
 * they agree) with each named place's system role, which the MCP tool leaves out.
 */
export async function accountsView(ctx: Ctx): Promise<AccountsView> {
  const money = await accounts.getBalances(ctx);
  const named = await accounts.listAccounts(ctx, { kinds: ['expense', 'income', 'person'] });
  return { accounts: money, ...namedPlaces(named) };
}

/**
 * GET /v1/questions/:id: one open question as its card, for a `?q=<id>` link; it may be a group
 * member the queue does not list on its own. Missing or someone else's (RLS): not found, as any
 * id. Answered, dismissed or superseded: not found too, saying so (the card has no status, and
 * the web treats a link to a closed question as gone).
 */
export async function openQuestion(ctx: Ctx, id: string): Promise<QuestionCardBase> {
  const questionId = requireId(id, 'question');
  const [row] = await ctx.tx<{ status: string }[]>`
    select status::text from nett.questions where id = ${questionId}`;
  if (row === undefined) throw new NettError('not_found', 'question not found');
  if (row.status !== 'open') throw new NettError('not_found', 'This question is no longer open.');
  return cardWithoutAi(await review.getQuestion(ctx, questionId));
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

/** One catalog row as the app reads it: the seven fields, then `smsSenders` only when it lists some. */
export function institutionView(i: Institution): InstitutionView {
  const senders = i.smsSenders ?? [];
  return {
    code: i.code,
    name: i.name,
    shortCode: i.shortCode,
    kind: i.kind,
    aliases: [...i.aliases],
    logo: i.logo,
    support: institutionSupport(i.code),
    ...(senders.length === 0 ? {} : { smsSenders: [...senders] }),
  };
}

/** GET /v1/institutions: every bank, card network and wallet, with the deprecated `support`. */
export function institutionViews(): InstitutionView[] {
  return INSTITUTIONS.map((i) => institutionView(i));
}

/** GET /v1/plan: the plan with the numbers the Plan screen shows next to it. */
export async function planScreen(ctx: Ctx): Promise<PlanScreen> {
  const plan = await planning.getPlan(ctx);
  const safeToSpend = safeToSpendForInstalledApp(await planning.getSafeToSpend(ctx));
  const goalViews = await goals.getGoals(ctx);
  const holdings = await goals.getHoldings(ctx);
  return { plan, safeToSpend, goals: goalViews, holdings };
}
