/** Every place of the user, loaded once per request (RLS-scoped), plus the profile settings. */
import { dateInZone } from '@nett/core/ledger/dates.ts';
import type { AccountKind, PlaceRef, SystemRole } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import { one } from '../db.ts';
import { NettError } from '../errors.ts';
import { toMinor } from './rows.ts';

export interface PlaceRow {
  id: string;
  kind: AccountKind;
  name: string;
  currency: string | null;
  bankCode: string | null;
  systemRole: SystemRole | null;
  archived: boolean;
  isSpendable: boolean;
  /** Lines posted to the place (ranks categories for question options). */
  uses: number;
}

export const MONEY_KINDS: ReadonlySet<AccountKind> = new Set([
  'bank',
  'credit_card',
  'cash',
  'wallet',
  'investment',
]);
export const STATEMENT_KINDS: ReadonlySet<AccountKind> = new Set(['bank', 'credit_card']);

export interface Places {
  readonly list: readonly PlaceRow[];
  readonly byId: ReadonlyMap<string, PlaceRow>;
  /** The system place with this role (always present after bootstrap). */
  role: (role: SystemRole) => PlaceRow;
  /** id of a PlaceRef. Throws not_found for ids that are not the user's. */
  resolve: (ref: PlaceRef) => string;
  /** A place by id, or not_found (never leaks whether another user's id exists). */
  get: (id: string) => PlaceRow;
}

interface PlaceDbRow {
  id: string;
  kind: AccountKind;
  name: string;
  currency: string | null;
  bank_code: string | null;
  system_role: SystemRole | null;
  archived: boolean;
  is_spendable: boolean;
  uses: unknown;
}

export async function loadPlaces(ctx: Ctx): Promise<Places> {
  const rows = await ctx.tx<PlaceDbRow[]>`
    select a.id, a.kind, a.name, a.currency, a.bank_code, a.system_role, a.archived_at is not null as archived,
           a.is_spendable,
           case when a.kind = 'expense' and a.system_role is null
                then (select count(*) from nett.ledger_lines l where l.account_id = a.id) else 0 end as uses
    from nett.accounts a
    order by a.sort_order, a.name, a.id`;
  const list: PlaceRow[] = rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    name: r.name,
    currency: r.currency,
    bankCode: r.bank_code,
    systemRole: r.system_role,
    archived: r.archived,
    isSpendable: r.is_spendable,
    uses: toMinor(r.uses),
  }));
  const byId = new Map(list.map((p) => [p.id, p]));
  const byRole = new Map(list.flatMap((p) => (p.systemRole ? [[p.systemRole, p] as const] : [])));
  const get = (id: string): PlaceRow => {
    const place = byId.get(id);
    if (!place) throw new NettError('not_found', 'place not found');
    return place;
  };
  const role = (r: SystemRole): PlaceRow => {
    const place = byRole.get(r);
    if (!place) throw new Error(`system place ${r} is missing`);
    return place;
  };
  return {
    list,
    byId,
    role,
    get,
    resolve: (ref) => (ref.by === 'id' ? get(ref.accountId).id : role(ref.role).id),
  };
}

export interface Profile {
  timeZone: string;
  thresholdMajor: number;
  baseCurrency: string;
  cashCheckWeekday: number;
  /** The first day Nett counts (YYYY-MM-DD), or null: everything counts. */
  trackFrom: string | null;
}

export async function loadProfile(ctx: Ctx): Promise<Profile> {
  const row = one(
    await ctx.tx<
      {
        timezone: string;
        push_threshold_major: number;
        base_currency: string;
        cash_check_weekday: number;
        track_from: string | null;
      }[]
    >`
      select timezone, push_threshold_major, base_currency, cash_check_weekday, track_from::text as track_from
      from nett.profiles where owner_id = ${ctx.userId}`,
    'profile',
  );
  return {
    timeZone: row.timezone,
    thresholdMajor: row.push_threshold_major,
    baseCurrency: row.base_currency.trim(),
    cashCheckWeekday: row.cash_check_weekday,
    trackFrom: row.track_from,
  };
}

/**
 * Whether an instant falls on a day before the first day Nett counts (profiles.track_from), in
 * the owner's zone. An SMS about such a day is never stored (docs/DECISIONS.md).
 */
export function beforeStart(instant: string, profile: Profile): boolean {
  return profile.trackFrom !== null && dateInZone(instant, profile.timeZone) < profile.trackFrom;
}

/** The place's currency, which money places always have. */
export function currencyOf(place: PlaceRow): string {
  if (place.currency === null) throw new NettError('invalid_input', `${place.name} has no currency`);
  return place.currency.trim();
}

/**
 * The currency of every money place, archived ones too (the ledger keeps their lines in it): what
 * core's actionFits needs so a transfer never files a payment across currencies.
 */
export function placeCurrencies(places: Places): Map<string, string> {
  return new Map(
    places.list.flatMap((p) =>
      MONEY_KINDS.has(p.kind) && p.currency !== null ? [[p.id, p.currency.trim()] as const] : [],
    ),
  );
}

/** Money places (bank, card, cash, wallet) that are not archived. */
export function moneyPlaces(places: Places): PlaceRow[] {
  return places.list.filter((p) => MONEY_KINDS.has(p.kind) && p.kind !== 'investment' && !p.archived);
}

/**
 * A transaction-scoped advisory lock on `key` (hashed with hashtextextended), held until commit;
 * every statement after it sees the previous holder's committed rows (READ COMMITTED). For
 * check-then-write use-cases that must not interleave.
 */
export async function advisoryLock(ctx: Ctx, key: string): Promise<void> {
  await ctx.tx`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}

/**
 * Per-place serialization for use-cases that read a place's balance and then post against it
 * (statement imports, cash counts): two of them planned on the same snapshot would both post.
 */
export type PlaceLock = 'import' | 'cash_count';

/** The advisory lock key (hashed with hashtextextended); tests watch pg_locks for it. */
export function placeLockKey(purpose: PlaceLock, placeId: string): string {
  return `nett.${purpose}:${placeId}`;
}

export async function lockPlace(ctx: Ctx, purpose: PlaceLock, placeId: string): Promise<void> {
  await advisoryLock(ctx, placeLockKey(purpose, placeId));
}

/**
 * The same lock without waiting: true when this transaction holds it now, because it already did
 * or just took it; false when another holds it. For a step that runs after locks a waiter must not
 * follow (D-070): it gives up instead of waiting.
 */
export async function tryLockPlace(ctx: Ctx, purpose: PlaceLock, placeId: string): Promise<boolean> {
  const [row] = await ctx.tx<{ locked: boolean }[]>`
    select pg_try_advisory_xact_lock(hashtextextended(${placeLockKey(purpose, placeId)}, 0)) as locked`;
  return row?.locked === true;
}

/**
 * The posting lock of a bank or card account (D-070), which statement imports, feed apply, SMS and
 * every bank posting take before their rows; other places have none. Call in id order for several.
 */
export async function lockPostingPlace(
  ctx: Ctx,
  place: { id: string; kind: AccountKind } | null,
): Promise<void> {
  if (place !== null && STATEMENT_KINDS.has(place.kind)) await lockPlace(ctx, 'import', place.id);
}
