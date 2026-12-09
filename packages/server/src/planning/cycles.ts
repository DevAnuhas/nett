/**
 * Pay cycles (§5.8): reading the current cycle, opening one when salary lands, and applying the
 * payday savings decision.
 */
import {
  cycleEndDate,
  cycleStatus,
  daysBetween,
  paydayNotification,
  proposeSavings,
  salaryProfileFor,
  savingsTransferQuestion,
  shouldOpenCycle,
} from '@nett/core/planning/index.ts';
import type { SalaryProfile } from '@nett/core/planning/index.ts';
import type { Currency, Minor, Money, SystemRole } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import { maybeOne } from '../db.ts';
import { NettError } from '../errors.ts';
import { guardBankLegs } from '../engine/feed-duplicates.ts';
import type { DuplicateWords } from '../engine/feed-duplicates.ts';
import { lockPostingPlace, STATEMENT_KINDS } from '../engine/places.ts';
import { planningHooks } from './hooks.ts';
import { insertTransaction, sourceFor } from './ledger.ts';
import { assertUuid, loadOwner, loadPlaces, loadPlanSettings, toMinor, toMinorOrNull } from './rows.ts';
import type { Owner, PlaceRow, PlanSettings } from './rows.ts';

export type SavingsStatus = 'none' | 'proposed' | 'confirmed' | 'skipped';

export interface Cycle {
  id: string;
  startsOn: string;
  endsOn: string;
  incomeTransactionId: string | null;
  income: Money;
  savingsMinor: Minor;
  savingsStatus: SavingsStatus;
  savingsTransactionId: string | null;
}

interface CycleRow {
  id: string;
  starts_on: string;
  ends_on: string;
  income_transaction_id: string | null;
  income_minor: bigint;
  currency: string;
  savings_proposed_minor: bigint;
  savings_status: SavingsStatus;
  savings_transaction_id: string | null;
}

function cycleFromRow(r: CycleRow): Cycle {
  return {
    id: r.id,
    startsOn: r.starts_on,
    endsOn: r.ends_on,
    incomeTransactionId: r.income_transaction_id,
    income: { minor: toMinor(r.income_minor), currency: r.currency },
    savingsMinor: toMinor(r.savings_proposed_minor),
    savingsStatus: r.savings_status,
    savingsTransactionId: r.savings_transaction_id,
  };
}

/** Savings Safe to spend holds back: the amount while proposed or confirmed, nothing once skipped. */
export function savingsHeldBack(cycle: Cycle): Minor {
  return cycle.savingsStatus === 'proposed' || cycle.savingsStatus === 'confirmed' ? cycle.savingsMinor : 0;
}

/**
 * The cycle Safe to spend runs on: the latest one that has started, while today is inside it or
 * the next payday is merely late (up to one default cycle length). Older → none: Safe to spend
 * shows no number, and says no recent payday (anyCycleStarted).
 */
export async function currentCycle(
  ctx: Ctx,
  today: string,
  graceDays: number,
): Promise<{ cycle: Cycle; overdue: boolean } | null> {
  const row = maybeOne(
    await ctx.tx<CycleRow[]>`
      select id, starts_on::text, ends_on::text, income_transaction_id, income_minor, currency,
             savings_proposed_minor, savings_status, savings_transaction_id
      from nett.pay_cycles where starts_on <= ${today}
      order by starts_on desc, created_at desc limit 1`,
  );
  if (!row) return null;
  const cycle = cycleFromRow(row);
  const status = cycleStatus(cycle, today, graceDays);
  if (status === 'stale' || status === 'future') return null;
  return { cycle, overdue: status === 'overdue' };
}

/** Whether any cycle has started by today: a payday was seen, even if too long ago to run on. */
export async function anyCycleStarted(ctx: Ctx, today: string): Promise<boolean> {
  const [row] = await ctx.tx<{ seen: boolean }[]>`
    select exists (select 1 from nett.pay_cycles where starts_on <= ${today}) as seen`;
  return row?.seen === true;
}

/** Complete cycles (ended before today), newest first. */
export async function completeCycles(ctx: Ctx, today: string, limit: number): Promise<Cycle[]> {
  const rows = await ctx.tx<CycleRow[]>`
    select id, starts_on::text, ends_on::text, income_transaction_id, income_minor, currency,
           savings_proposed_minor, savings_status, savings_transaction_id
    from nett.pay_cycles where ends_on < ${today}
    order by starts_on desc, created_at desc limit ${limit}`;
  return rows.map((r) => cycleFromRow(r));
}

// ------------------------------------------------------------------------------------------
// Income landing
// ------------------------------------------------------------------------------------------

interface CandidateRow {
  transaction_id: string;
  purchase_date: string;
  description: string;
  merchant: string | null;
  income_account_id: string;
  system_role: SystemRole | null;
  currency: string;
  amount: string;
}

interface ProfileRow {
  account_id: string;
  is_salary: boolean;
  payer_pattern: string | null;
  expected_minor: bigint | null;
  expected_day: number | null;
}

/** Income credits among the given transactions that have not opened a cycle yet (oldest first). */
async function incomeCandidates(ctx: Ctx, ids: readonly string[]): Promise<CandidateRow[]> {
  return ctx.tx<CandidateRow[]>`
    select t.id as transaction_id, t.purchase_date::text as purchase_date, t.description, t.merchant,
           l.account_id as income_account_id, a.system_role, l.currency, (-sum(l.amount_minor))::text as amount
    from nett.transactions t
    join nett.ledger_lines l on l.transaction_id = t.id
    join nett.accounts a on a.id = l.account_id and a.kind = 'income'
    where t.id = any(${[...ids]}::uuid[]) and t.state <> 'void' and t.kind <> 'asset_sale'
      and not exists (select 1 from nett.pay_cycles c where c.income_transaction_id = t.id)
    group by t.id, l.account_id, a.system_role, l.currency
    having sum(l.amount_minor) < 0
    order by t.purchase_date, t.created_at, t.id, l.account_id`;
}

async function salaryProfiles(ctx: Ctx): Promise<(SalaryProfile & { expectedDay: number | null })[]> {
  const rows = await ctx.tx<ProfileRow[]>`
    select account_id, is_salary, payer_pattern, expected_minor, expected_day from nett.income_profiles`;
  return rows.map((r) => ({
    accountId: r.account_id,
    isSalary: r.is_salary,
    payerPattern: r.payer_pattern,
    expectedMinor: toMinorOrNull(r.expected_minor),
    expectedDay: r.expected_day,
  }));
}

interface Proposal {
  amount: Money;
  from: PlaceRow;
  to: PlaceRow;
}

/** The savings transfer to propose, or null when the plan has none or its accounts can't take it. */
async function proposalFor(ctx: Ctx, plan: PlanSettings, income: Money): Promise<Proposal | null> {
  if (plan.savingsMode === 'none' || plan.savingsFromAccountId === null || plan.savingsToAccountId === null) {
    return null;
  }
  const places = await loadPlaces(ctx, [plan.savingsFromAccountId, plan.savingsToAccountId]);
  const from = places.get(plan.savingsFromAccountId);
  const to = places.get(plan.savingsToAccountId);
  const usable = (p: PlaceRow | undefined): p is PlaceRow =>
    p !== undefined && !p.archived && p.currency === income.currency;
  if (!usable(from) || !usable(to)) return null;
  const minor = proposeSavings({ mode: plan.savingsMode, value: plan.savingsValue, income });
  return minor > 0 ? { amount: { minor, currency: income.currency }, from, to } : null;
}

interface OpenCycle {
  candidate: CandidateRow;
  income: Money;
  endsOn: string;
}

async function openCycle(
  ctx: Ctx,
  owner: Owner,
  plan: PlanSettings,
  open: OpenCycle & { notify: boolean },
): Promise<void> {
  const { candidate, income, endsOn, notify } = open;
  const startsOn = candidate.purchase_date;
  // Salary came before the previous cycle's planned end: that cycle ends the day before.
  await ctx.tx`
    update nett.pay_cycles set ends_on = ${startsOn}::date - 1
    where starts_on < ${startsOn} and ends_on >= ${startsOn}`;
  // Back-filled history (a cycle already over) never asks about savings.
  const proposal = daysBetween(endsOn, owner.today) > 0 ? null : await proposalFor(ctx, plan, income);
  const inserted = await ctx.tx<{ id: string }[]>`
    insert into nett.pay_cycles (starts_on, ends_on, income_transaction_id, income_minor, currency,
                                 savings_proposed_minor, savings_status)
    values (${startsOn}, ${endsOn}, ${candidate.transaction_id}, ${income.minor}, ${income.currency},
            ${proposal?.amount.minor ?? 0}, ${proposal ? 'proposed' : 'none'})
    returning id`;
  const cycleId = inserted[0]?.id;
  if (cycleId === undefined || !proposal) return;
  const question = {
    cycleId,
    incomeTransactionId: candidate.transaction_id,
    income,
    incomeDate: startsOn,
    savings: proposal.amount,
    from: { id: proposal.from.id, name: proposal.from.name },
    to: { id: proposal.to.id, name: proposal.to.name },
  };
  const hooks = planningHooks();
  const questionId = await hooks.raiseQuestion(ctx, savingsTransferQuestion(question), {
    transactionId: candidate.transaction_id,
    push: notify,
  });
  // Not asked: the income is dated before the first day Nett counts. Quiet (a bank feed posting):
  // the cycle opens and the question waits in the queue, with no alert.
  if (questionId === null || !notify) return;
  await hooks.enqueueNotification(ctx, paydayNotification({ ...question, questionId }));
}

/**
 * §5.8 "Income landing". Cheap when nothing is income (one indexed query); idempotent (a
 * transaction opens at most one cycle, and no cycle opens within 10 days of another).
 */
export async function detectPaydays(
  ctx: Ctx,
  transactionIds: readonly string[],
  opts: { notify?: boolean } = {},
): Promise<void> {
  if (transactionIds.length === 0) return;
  for (const id of transactionIds) assertUuid(id, 'transaction');
  const candidates = await incomeCandidates(ctx, transactionIds);
  if (candidates.length === 0) return;
  // One payday at a time per owner: concurrent SMS + statement imports must not both open a cycle.
  await ctx.tx`select pg_advisory_xact_lock(hashtextextended(${`nett.pay_cycles:${ctx.userId}`}, 0))`;
  const [owner, plan, profiles] = await Promise.all([
    loadOwner(ctx),
    loadPlanSettings(ctx),
    salaryProfiles(ctx),
  ]);
  const startRows = await ctx.tx<{ starts_on: string }[]>`select starts_on::text from nett.pay_cycles`;
  const starts = startRows.map((r) => r.starts_on);
  const opened = new Set<string>();
  for (const candidate of candidates) {
    if (opened.has(candidate.transaction_id)) continue;
    const income = { minor: toMinor(candidate.amount), currency: candidate.currency };
    const profile = salaryProfileFor(
      {
        incomeAccountId: candidate.income_account_id,
        incomeRole: candidate.system_role,
        amount: income,
        description: candidate.description,
        merchant: candidate.merchant,
      },
      profiles,
      owner.baseCurrency,
    );
    if (!profile || !shouldOpenCycle(candidate.purchase_date, starts)) continue;
    const expectedDay = profiles.find((p) => p.accountId === profile.accountId)?.expectedDay ?? null;
    const endsOn = cycleEndDate({
      startsOn: candidate.purchase_date,
      expectedDay,
      defaultCycleDays: plan.defaultCycleDays,
    });
    // oxlint-disable-next-line eslint/no-await-in-loop -- each cycle depends on the ones opened before it
    await openCycle(ctx, owner, plan, { candidate, income, endsOn, notify: opts.notify !== false });
    starts.push(candidate.purchase_date);
    opened.add(candidate.transaction_id);
  }
}

// ------------------------------------------------------------------------------------------
// Savings decision
// ------------------------------------------------------------------------------------------

export interface SavingsDecision {
  cycleId: string;
  decision: 'confirm' | 'skip';
  amountMinor?: number;
  /** Move it even if the bank feed may already have it: the person confirmed (D-128). */
  confirmNotDuplicate?: boolean;
}

async function lockCycle(ctx: Ctx, cycleId: string): Promise<Cycle> {
  assertUuid(cycleId, 'cycle');
  const row = maybeOne(
    await ctx.tx<CycleRow[]>`
      select id, starts_on::text, ends_on::text, income_transaction_id, income_minor, currency,
             savings_proposed_minor, savings_status, savings_transaction_id
      from nett.pay_cycles where id = ${cycleId} for update`,
  );
  if (!row) throw new NettError('not_found', 'pay cycle not found');
  return cycleFromRow(row);
}

async function savingsAccounts(
  ctx: Ctx,
  plan: PlanSettings,
  currency: Currency,
): Promise<{ from: PlaceRow; to: PlaceRow }> {
  if (plan.savingsFromAccountId === null || plan.savingsToAccountId === null) {
    throw new NettError('invalid_input', 'Choose where savings move from and to first (Plan → Savings).');
  }
  const places = await loadPlaces(ctx, [plan.savingsFromAccountId, plan.savingsToAccountId]);
  const from = places.get(plan.savingsFromAccountId);
  const to = places.get(plan.savingsToAccountId);
  for (const place of [from, to]) {
    if (!place) throw new NettError('invalid_input', 'A savings account in the plan no longer exists.');
    if (place.archived) {
      throw new NettError('invalid_input', `${place.name} is archived; update the savings plan.`);
    }
    if (place.currency !== currency) {
      throw new NettError(
        'invalid_input',
        `${place.name} is not in ${currency}, the currency of this payday.`,
      );
    }
  }
  if (!from || !to) throw new NettError('invalid_input', 'The savings plan is incomplete.');
  return { from, to };
}

/**
 * What a savings confirmation the bank feed may already have says (`bank_feed_duplicate`). Every
 * client gets these words, so they suggest only what any client can do; each offers its own way
 * past a different transfer (the web's Move anyway, MCP's confirmNotDuplicate).
 */
export const SAVINGS_FEED_DUPLICATE: DuplicateWords = (found) =>
  `This transfer may already be in the bank feed: ${found}. If that is this transfer, skip the savings.`;

/**
 * The plan's bank and card savings accounts' posting locks, in id order, before the cycle row and
 * before an answer's income transaction: a posting holds its account's lock when payday detection
 * updates cycles, and an SMS or import holds it while it locks that income line (D-070).
 */
export async function lockSavingsPostings(ctx: Ctx): Promise<void> {
  await lockSavingsAccounts(ctx, await loadPlanSettings(ctx));
}

async function lockSavingsAccounts(ctx: Ctx, plan: PlanSettings): Promise<void> {
  const ids = [plan.savingsFromAccountId, plan.savingsToAccountId].filter((id) => id !== null);
  const places = await loadPlaces(ctx, ids);
  for (const place of [...places.values()].toSorted((a, b) => a.id.localeCompare(b.id))) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- shared posting locks are acquired in stable order
    await lockPostingPlace(ctx, place);
  }
}

/**
 * confirm → an estimated own-account transfer from → to (both lines pending until statements
 * clear them), cycle confirmed; skip → cycle skipped. Repeating a decision returns the same result;
 * skipping after the money moved is a conflict (void the transfer instead). Confirming takes the
 * accounts' posting locks and the bank feed check like every other posting path.
 */
export async function decideSavings(
  ctx: Ctx,
  input: SavingsDecision,
): Promise<{ transactionId: string | null }> {
  if (input.decision === 'confirm') await lockSavingsAccounts(ctx, await loadPlanSettings(ctx));
  const cycle = await lockCycle(ctx, input.cycleId);
  if (input.decision === 'skip') {
    if (cycle.savingsStatus === 'confirmed') {
      throw new NettError('conflict', 'The savings transfer is already recorded; void it to undo.');
    }
    if (cycle.savingsStatus !== 'skipped') {
      await ctx.tx`update nett.pay_cycles set savings_status = 'skipped' where id = ${cycle.id}`;
    }
    return { transactionId: null };
  }
  if (cycle.savingsStatus === 'confirmed') return { transactionId: cycle.savingsTransactionId };
  const amount = input.amountMinor ?? cycle.savingsMinor;
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new NettError('invalid_input', 'Say how much to move to savings (amountMinor).');
  }
  const plan = await loadPlanSettings(ctx);
  const { from, to } = await savingsAccounts(ctx, plan, cycle.income.currency);
  const { today } = await loadOwner(ctx);
  const { currency } = cycle.income;
  const legs = [
    { place: from, amount: { minor: -amount, currency } },
    { place: to, amount: { minor: amount, currency } },
  ].flatMap(({ place, amount: money }) =>
    STATEMENT_KINDS.has(place.kind) ? [{ accountId: place.id, amount: money }] : [],
  );
  await guardBankLegs(
    ctx,
    { date: today, description: `Savings: ${from.name} to ${to.name}`, legs },
    { words: SAVINGS_FEED_DUPLICATE, confirmNotDuplicate: input.confirmNotDuplicate === true },
  );
  const transactionId = await insertTransaction(ctx, {
    kind: 'transfer',
    state: 'estimated',
    source: sourceFor(ctx.actor.type),
    purchaseDate: today,
    description: `Savings: ${from.name} to ${to.name}`,
    lines: [
      { accountId: from.id, amountMinor: -amount, currency: cycle.income.currency },
      { accountId: to.id, amountMinor: amount, currency: cycle.income.currency },
    ],
  });
  await ctx.tx`
    update nett.pay_cycles
    set savings_status = 'confirmed', savings_transaction_id = ${transactionId}, savings_proposed_minor = ${amount}
    where id = ${cycle.id}`;
  return { transactionId };
}
