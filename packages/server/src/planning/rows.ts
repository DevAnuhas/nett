/**
 * Shared reads and row conversions for the planning modules (accounts, planning, goals).
 *
 * postgres.js returns bigint columns as JS BigInt, numeric (e.g. sum(bigint)) as strings and date
 * columns as Date objects. Queries here cast dates to text and every amount goes through
 * `toMinor`, which accepts all three numeric shapes and refuses anything that is not a safe integer.
 */
import { localDate } from '@nett/core/planning/index.ts';
import type { AccountKind, Currency, Minor, SystemRole } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import { maybeOne } from '../db.ts';
import { NettError } from '../errors.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

/** Ids from input must look like ids before they reach SQL (a malformed id would abort the transaction). */
export function assertUuid(value: unknown, what: string): string {
  if (!isUuid(value)) throw new NettError('invalid_input', `${what} is not a valid id`);
  return value;
}

/** bigint / numeric / int column value → safe integer minor units. */
export function toMinor(value: unknown): Minor {
  if (typeof value !== 'bigint' && typeof value !== 'string' && typeof value !== 'number') {
    throw new TypeError(`not an amount: ${String(value)}`);
  }
  const n = Number(value);
  if (!Number.isSafeInteger(n)) throw new RangeError(`amount is not a safe integer: ${String(value)}`);
  return n === 0 ? 0 : n;
}

export function toMinorOrNull(value: unknown): Minor | null {
  return value === null || value === undefined ? null : toMinor(value);
}

export interface Owner {
  baseCurrency: Currency;
  timeZone: string;
  /** The owner's calendar date at ctx.now. */
  today: string;
}

export async function loadOwner(ctx: Ctx): Promise<Owner> {
  const row = maybeOne(
    await ctx.tx<{ base_currency: string; timezone: string }[]>`
      select base_currency, timezone from nett.profiles where owner_id = ${ctx.userId}`,
  );
  const baseCurrency = row?.base_currency ?? 'LKR';
  const timeZone = row?.timezone ?? 'Asia/Colombo';
  return { baseCurrency, timeZone, today: localDate(ctx.now, timeZone) };
}

export interface PlanSettings {
  savingsMode: 'none' | 'fixed' | 'percent';
  savingsValue: number;
  savingsFromAccountId: string | null;
  savingsToAccountId: string | null;
  reservedMinor: Minor;
  defaultCycleDays: number;
}

const DEFAULT_PLAN: PlanSettings = {
  savingsMode: 'none',
  savingsValue: 0,
  savingsFromAccountId: null,
  savingsToAccountId: null,
  reservedMinor: 0,
  defaultCycleDays: 30,
};

export async function loadPlanSettings(ctx: Ctx): Promise<PlanSettings> {
  const row = maybeOne(
    await ctx.tx<
      {
        savings_mode: PlanSettings['savingsMode'];
        savings_value: bigint;
        savings_from_account_id: string | null;
        savings_to_account_id: string | null;
        reserved_minor: bigint;
        default_cycle_days: number;
      }[]
    >`select savings_mode, savings_value, savings_from_account_id, savings_to_account_id, reserved_minor,
             default_cycle_days
      from nett.plan_settings where owner_id = ${ctx.userId}`,
  );
  if (!row) return DEFAULT_PLAN;
  return {
    savingsMode: row.savings_mode,
    savingsValue: toMinor(row.savings_value),
    savingsFromAccountId: row.savings_from_account_id,
    savingsToAccountId: row.savings_to_account_id,
    reservedMinor: toMinor(row.reserved_minor),
    defaultCycleDays: row.default_cycle_days,
  };
}

export interface PlaceRow {
  id: string;
  kind: AccountKind;
  name: string;
  currency: Currency | null;
  bankCode: string | null;
  numberMasked: string | null;
  systemRole: SystemRole | null;
  isSpendable: boolean;
  icon: string | null;
  archived: boolean;
}

interface RawPlace {
  id: string;
  kind: AccountKind;
  name: string;
  currency: string | null;
  bank_code: string | null;
  number_masked: string | null;
  system_role: SystemRole | null;
  is_spendable: boolean;
  icon: string | null;
  archived: boolean;
}

export function placeFromRow(r: RawPlace): PlaceRow {
  return {
    id: r.id,
    kind: r.kind,
    name: r.name,
    currency: r.currency,
    bankCode: r.bank_code,
    numberMasked: r.number_masked,
    systemRole: r.system_role,
    isSpendable: r.is_spendable,
    icon: r.icon,
    archived: r.archived,
  };
}

/** Reads places through RLS; another owner's id is simply absent. */
export async function loadPlaces(ctx: Ctx, ids: readonly string[]): Promise<Map<string, PlaceRow>> {
  if (ids.length === 0) return new Map();
  const rows = await ctx.tx<RawPlace[]>`
    select id, kind, name, currency, bank_code, number_masked, system_role, is_spendable, icon,
           archived_at is not null as archived
    from nett.accounts where id = any(${[...ids]}::uuid[])`;
  return new Map(rows.map((r) => [r.id, placeFromRow(r)]));
}

export interface PlaceRequirement {
  /** Used in messages: 'category', 'savings account', ... */
  what: string;
  kinds?: readonly AccountKind[];
  allowArchived?: boolean;
  currency?: Currency;
}

/** A place the caller may use: own (else not_found), of an allowed kind, active, in the currency. */
export async function requirePlace(ctx: Ctx, id: string, req: PlaceRequirement): Promise<PlaceRow> {
  assertUuid(id, req.what);
  const places = await loadPlaces(ctx, [id]);
  const place = places.get(id);
  if (!place) throw new NettError('not_found', `${req.what} not found`);
  if (req.kinds && !req.kinds.includes(place.kind)) {
    throw new NettError('invalid_input', `${place.name} can't be used as the ${req.what}`);
  }
  if (place.archived && req.allowArchived !== true) {
    throw new NettError('invalid_input', `${place.name} is archived`);
  }
  if (req.currency !== undefined && place.currency !== null && place.currency !== req.currency) {
    throw new NettError('invalid_input', `${place.name} is in ${place.currency}, not ${req.currency}`);
  }
  return place;
}

/** The id of a system place (created for every owner by nett.bootstrap_owner). */
export async function systemPlaceId(ctx: Ctx, role: SystemRole): Promise<string> {
  const row = maybeOne(
    await ctx.tx<{ id: string }[]>`select id from nett.accounts where system_role = ${role}`,
  );
  if (!row) throw new Error(`system place ${role} is missing for this owner`);
  return row.id;
}
