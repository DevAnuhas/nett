/** setPlan sections for goals, holdings and prices (§5.9). */
import { daysBetween, goalTarget, PlanningError } from '@nett/core/planning/index.ts';
import type { AccountKind, Currency, Minor } from '@nett/core/types.ts';
import { createAccount } from '../accounts.ts';
import type { Ctx } from '../db.ts';
import { maybeOne, one } from '../db.ts';
import { NettError } from '../errors.ts';
import type { Section } from './plan-write.ts';
import { loadPlaces, requirePlace, toMinorOrNull } from './rows.ts';
import type { Owner } from './rows.ts';
import type { ValidGoal, ValidHolding } from './validate.ts';

const FUNDING_KINDS: ReadonlySet<AccountKind> = new Set(['bank', 'cash', 'wallet', 'investment']);

/** Explicit value, else the stored one (undefined = keep; null = clear where the field allows it). */
function keep<T>(given: T | undefined, stored: T): T {
  if (given === undefined) return stored;
  return given;
}

// ------------------------------------------------------------------------------------------
// Goals
// ------------------------------------------------------------------------------------------

interface GoalRow {
  currency: string;
  target_minor: bigint | null;
  unit_label: string | null;
  unit_price_minor: bigint | null;
  quantity_milli: bigint | null;
  deposit_bps: number | null;
  funding_account_ids: string[];
  funding_holding_ids: string[];
  target_date: string | null;
  archived: boolean;
}

interface MergedGoal {
  currency: Currency;
  targetMode: ValidGoal['targetMode'];
  targetMinor: Minor | null;
  unitLabel: string | null;
  unitPriceMinor: Minor | null;
  quantityMilli: number | null;
  depositBps: number | null;
  fundingAccountIds: string[];
  fundingHoldingIds: string[];
  targetDate: string | null;
  archived: boolean;
}

/**
 * A fixed goal has no units. Its unit label, price and quantity are dropped, so a per-unit goal
 * switched to a fixed one stops showing them: GoalView has no mode, and readers (the web and the
 * iPhone app) take a goal with a unit price and a quantity for a per-unit one.
 */
function mergeTarget(g: ValidGoal, stored: GoalRow | null) {
  const perUnit = g.targetMode === 'per_unit';
  return {
    targetMode: g.targetMode,
    targetMinor: keep(g.targetMinor, toMinorOrNull(stored?.target_minor)),
    unitLabel: perUnit ? keep(g.unitLabel, stored?.unit_label ?? null) : null,
    unitPriceMinor: perUnit ? keep(g.unitPriceMinor, toMinorOrNull(stored?.unit_price_minor)) : null,
    quantityMilli: perUnit ? keep(g.quantityMilli, toMinorOrNull(stored?.quantity_milli)) : null,
    depositBps: keep(g.depositBps, stored?.deposit_bps ?? null),
  };
}

function mergeGoal(g: ValidGoal, stored: GoalRow | null, owner: Owner): MergedGoal {
  return {
    ...mergeTarget(g, stored),
    currency: g.currency ?? stored?.currency ?? owner.baseCurrency,
    fundingAccountIds: g.fundingAccountIds ?? stored?.funding_account_ids ?? [],
    fundingHoldingIds: g.fundingHoldingIds ?? stored?.funding_holding_ids ?? [],
    targetDate: keep(g.targetDate, stored?.target_date ?? null),
    archived: g.archived ?? stored?.archived ?? false,
  };
}

function assertTarget(goal: MergedGoal): void {
  try {
    goalTarget(goal);
  } catch (error) {
    if (!(error instanceof PlanningError)) throw error;
    const need = goal.targetMode === 'fixed' ? 'targetMinor' : 'unitPriceMinor and quantityMilli';
    throw new NettError('invalid_input', `A ${goal.targetMode.replace('_', '-')} goal needs ${need}.`);
  }
}

async function assertFunding(ctx: Ctx, goal: MergedGoal): Promise<void> {
  const places = await loadPlaces(ctx, goal.fundingAccountIds);
  for (const id of goal.fundingAccountIds) {
    const place = places.get(id);
    if (!place) throw new NettError('not_found', 'funding account not found');
    if (!FUNDING_KINDS.has(place.kind) || place.currency !== goal.currency) {
      throw new NettError('invalid_input', `${place.name} can't fund a ${goal.currency} goal`);
    }
  }
  if (goal.fundingHoldingIds.length === 0) return;
  const holdings = await ctx.tx<{ id: string; name: string; currency: string; closed: boolean }[]>`
    select id, name, currency, closed_at is not null as closed
    from nett.holdings where id = any(${goal.fundingHoldingIds}::uuid[])`;
  for (const id of goal.fundingHoldingIds) {
    const h = holdings.find((x) => x.id === id);
    if (!h) throw new NettError('not_found', 'funding holding not found');
    if (h.currency !== goal.currency || h.closed) {
      throw new NettError('invalid_input', `${h.name} can't fund a ${goal.currency} goal`);
    }
  }
}

export async function setGoal(ctx: Ctx, owner: Owner, g: ValidGoal): Promise<void> {
  const rows =
    g.id === undefined
      ? []
      : await ctx.tx<GoalRow[]>`
          select currency, target_minor, unit_label, unit_price_minor, quantity_milli, deposit_bps,
                 funding_account_ids, funding_holding_ids, target_date::text, archived_at is not null as archived
          from nett.goals where id = ${g.id}`;
  const stored = maybeOne(rows);
  if (g.id !== undefined && !stored) throw new NettError('not_found', 'goal not found');
  const goal = mergeGoal(g, stored, owner);
  assertTarget(goal);
  await assertFunding(ctx, goal);
  if (g.id === undefined) {
    await ctx.tx`
      insert into nett.goals (name, currency, target_mode, target_minor, unit_label, unit_price_minor, quantity_milli,
                              deposit_bps, funding_account_ids, funding_holding_ids, target_date, archived_at)
      values (${g.name}, ${goal.currency}, ${goal.targetMode}, ${goal.targetMinor}, ${goal.unitLabel},
              ${goal.unitPriceMinor}, ${goal.quantityMilli}, ${goal.depositBps}, ${goal.fundingAccountIds}::uuid[],
              ${goal.fundingHoldingIds}::uuid[], ${goal.targetDate}, ${goal.archived ? ctx.now : null})`;
    return;
  }
  await ctx.tx`
    update nett.goals set name = ${g.name}, currency = ${goal.currency}, target_mode = ${goal.targetMode},
      target_minor = ${goal.targetMinor}, unit_label = ${goal.unitLabel}, unit_price_minor = ${goal.unitPriceMinor},
      quantity_milli = ${goal.quantityMilli}, deposit_bps = ${goal.depositBps},
      funding_account_ids = ${goal.fundingAccountIds}::uuid[], funding_holding_ids = ${goal.fundingHoldingIds}::uuid[],
      target_date = ${goal.targetDate},
      archived_at = case when ${goal.archived} then coalesce(archived_at, ${ctx.now}) else null end
    where id = ${g.id}`;
}

// ------------------------------------------------------------------------------------------
// Holdings
// ------------------------------------------------------------------------------------------

interface HoldingRow {
  account_id: string;
  kind: ValidHolding['kind'];
  currency: string;
  units_micro: bigint | null;
  principal_minor: bigint | null;
  rate_bps: number | null;
  start_date: string | null;
  maturity_date: string | null;
  reminder_days: number | null;
  manual_value_minor: bigint | null;
  valued_on: string | null;
}

const FIELDS_BY_KIND: Record<ValidHolding['kind'], readonly (keyof ValidHolding)[]> = {
  mmf: ['unitsMicro'],
  fixed_deposit: ['principalMinor', 'rateBps', 'startDate', 'maturityDate', 'reminderDays'],
  manual_asset: ['manualValueMinor', 'valuedOn'],
};
const KIND_FIELDS: readonly (keyof ValidHolding)[] = Object.values(FIELDS_BY_KIND).flat();

/** Fields of another kind (unitsMicro on a deposit) are a mistake worth saying out loud. */
function assertFieldsFit(h: ValidHolding): void {
  const stray = KIND_FIELDS.filter((f) => h[f] !== undefined && !FIELDS_BY_KIND[h.kind].includes(f));
  if (stray.length > 0) {
    throw new NettError(
      'invalid_input',
      `${stray.join(', ')} ${stray.length === 1 ? 'does' : 'do'} not apply to ${h.kind}`,
    );
  }
}

interface HoldingValues {
  unitsMicro: number | null;
  principalMinor: Minor | null;
  rateBps: number | null;
  startDate: string | null;
  maturityDate: string | null;
  reminderDays: number;
  manualValueMinor: Minor | null;
  valuedOn: string | null;
}

function mergeHolding(h: ValidHolding, stored: HoldingRow | null, today: string): HoldingValues {
  return {
    unitsMicro: keep(h.unitsMicro, toMinorOrNull(stored?.units_micro)),
    principalMinor: keep(h.principalMinor, toMinorOrNull(stored?.principal_minor)),
    rateBps: keep(h.rateBps, stored?.rate_bps ?? null),
    startDate: keep(h.startDate, stored?.start_date ?? null),
    maturityDate: keep(h.maturityDate, stored?.maturity_date ?? null),
    reminderDays: keep(h.reminderDays, stored?.reminder_days ?? 7),
    manualValueMinor: keep(h.manualValueMinor, toMinorOrNull(stored?.manual_value_minor)),
    valuedOn: keep(h.valuedOn, stored?.valued_on ?? (h.kind === 'manual_asset' ? today : null)),
  };
}

function assertComplete(kind: ValidHolding['kind'], v: HoldingValues): void {
  const required: Record<ValidHolding['kind'], Record<string, unknown>> = {
    mmf: { unitsMicro: v.unitsMicro },
    fixed_deposit: {
      principalMinor: v.principalMinor,
      rateBps: v.rateBps,
      startDate: v.startDate,
      maturityDate: v.maturityDate,
    },
    manual_asset: { manualValueMinor: v.manualValueMinor },
  };
  const missing = Object.entries(required[kind])
    .filter(([, value]) => value === null || value === undefined)
    .map(([field]) => field);
  if (missing.length > 0) {
    throw new NettError('invalid_input', `A ${kind} holding needs ${missing.join(', ')}.`);
  }
  if (v.startDate !== null && v.maturityDate !== null && daysBetween(v.startDate, v.maturityDate) <= 0) {
    throw new NettError('invalid_input', 'A fixed deposit matures after it starts.');
  }
}

/** The investment place a holding sits on: the given one, the stored one, or a new one named after it. */
async function holdingAccount(ctx: Ctx, owner: Owner, h: ValidHolding, stored: HoldingRow | null) {
  if (h.accountId !== undefined) {
    const place = await requirePlace(ctx, h.accountId, { what: 'investment account', kinds: ['investment'] });
    return { id: place.id, currency: place.currency ?? owner.baseCurrency };
  }
  if (stored) return { id: stored.account_id, currency: stored.currency };
  const created = await createAccount(ctx, {
    kind: 'investment',
    name: h.name,
    currency: h.currency ?? owner.baseCurrency,
  });
  return { id: created.id, currency: created.currency ?? owner.baseCurrency };
}

async function storedHolding(ctx: Ctx, h: ValidHolding): Promise<HoldingRow | null> {
  if (h.id === undefined) return null;
  const rows = await ctx.tx<HoldingRow[]>`
    select account_id, kind, currency, units_micro, principal_minor, rate_bps, start_date::text, maturity_date::text,
           reminder_days, manual_value_minor, valued_on::text
    from nett.holdings where id = ${h.id}`;
  const stored = maybeOne(rows);
  if (!stored) throw new NettError('not_found', 'holding not found');
  if (stored.kind !== h.kind) throw new NettError('invalid_input', "A holding's kind can't change.");
  return stored;
}

export async function setHolding(ctx: Ctx, owner: Owner, h: ValidHolding): Promise<void> {
  assertFieldsFit(h);
  const stored = await storedHolding(ctx, h);
  const v = mergeHolding(h, stored, owner.today);
  assertComplete(h.kind, v);
  const account = await holdingAccount(ctx, owner, h, stored);
  if (h.currency !== undefined && h.currency !== account.currency) {
    throw new NettError(
      'invalid_input',
      `The investment account is in ${account.currency}, not ${h.currency}.`,
    );
  }
  if (h.id === undefined) {
    await ctx.tx`
      insert into nett.holdings (account_id, kind, name, currency, units_micro, principal_minor, rate_bps, start_date,
                                 maturity_date, reminder_days, manual_value_minor, valued_on, closed_at)
      values (${account.id}, ${h.kind}, ${h.name}, ${account.currency}, ${v.unitsMicro}, ${v.principalMinor},
              ${v.rateBps}, ${v.startDate}, ${v.maturityDate}, ${v.reminderDays}, ${v.manualValueMinor}, ${v.valuedOn},
              ${h.closed === true ? ctx.now : null})`;
    return;
  }
  await ctx.tx`
    update nett.holdings set account_id = ${account.id}, name = ${h.name}, currency = ${account.currency},
      units_micro = ${v.unitsMicro}, principal_minor = ${v.principalMinor}, rate_bps = ${v.rateBps},
      start_date = ${v.startDate}, maturity_date = ${v.maturityDate}, reminder_days = ${v.reminderDays},
      manual_value_minor = ${v.manualValueMinor}, valued_on = ${v.valuedOn},
      closed_at = case when ${h.closed === undefined} then closed_at
                       when ${h.closed === true} then coalesce(closed_at, ${ctx.now}) else null end
    where id = ${h.id}`;
}

/** Latest unit price of an MMF (manual, or the user's agent; D-018). One price per day. */
export async function setHoldingPrice(
  ctx: Ctx,
  owner: Owner,
  input: Section<'holding_price'>,
): Promise<void> {
  if (daysBetween(input.asOf, owner.today) < 0) {
    throw new NettError('invalid_input', 'A price can only be for today or an earlier day.');
  }
  const holding = one(
    await ctx.tx<{ id: string; kind: string; name: string }[]>`
      select id, kind, name from nett.holdings where id = ${input.holdingId}`,
    'holding',
  );
  if (holding.kind !== 'mmf') throw new NettError('invalid_input', `${holding.name} is not priced per unit.`);
  const isAgent = ctx.actor.type === 'agent_token' || ctx.actor.type === 'oauth';
  const source = input.source ?? (isAgent ? 'agent' : 'manual');
  await ctx.tx`
    insert into nett.holding_prices (holding_id, price_micro, as_of, source)
    values (${holding.id}, ${input.priceMicro}, ${input.asOf}, ${source})
    on conflict (holding_id, as_of) do update set price_micro = excluded.price_micro, source = excluded.source`;
}
