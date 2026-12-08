/** Shared pieces of manual / agent entries: dates, money places, state, classification fallback. */
import { dateInZone, isIsoDate } from '@nett/core/ledger/dates.ts';
import { isCurrency } from '@nett/core/money.ts';
import { normalizeMerchant } from '@nett/core/parsers/index.ts';
import type { Money } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import { NettError } from '../errors.ts';
import type { PlaceRow, Places, Profile } from './places.ts';
import { currencyOf, MONEY_KINDS, STATEMENT_KINDS } from './places.ts';

export function entryDate(ctx: Ctx, profile: Profile, date?: string): string {
  if (date === undefined) return dateInZone(ctx.now, profile.timeZone);
  if (!isIsoDate(date)) throw new NettError('invalid_input', 'dates are YYYY-MM-DD');
  return date;
}

/**
 * The day money moved for something the person records by hand (Add, Settle up): today in the
 * owner's time zone unless given, and never after today there (D-071).
 */
export function pastEntryDate(ctx: Ctx, profile: Profile, date?: string): string {
  const day = entryDate(ctx, profile, date);
  if (day > dateInZone(ctx.now, profile.timeZone)) {
    // detail lets a client say it in its own words (the web: "The date can't be in the future.").
    throw new NettError('invalid_input', "the date can't be in the future", {
      field: 'date',
      reason: 'future',
    });
  }
  return day;
}

export function assertAmount(amount: Money): void {
  if (!Number.isSafeInteger(amount.minor) || amount.minor <= 0) {
    throw new NettError('invalid_input', 'the amount must be positive');
  }
  if (!isCurrency(amount.currency)) throw new NettError('invalid_input', 'invalid currency');
}

/** A live money place (bank, card, cash, wallet) whose currency is the amount's. */
export function moneyPlace(places: Places, id: string, currency: string): PlaceRow {
  const place = places.get(id);
  if (!MONEY_KINDS.has(place.kind) || place.kind === 'investment' || place.archived) {
    throw new NettError('invalid_input', `${place.name} is not a bank, card, cash or wallet place`);
  }
  if (currencyOf(place) !== currency) {
    throw new NettError('invalid_input', `${place.name} is in ${currencyOf(place)}`);
  }
  return place;
}

/** Entries on a statement place (or with an unknown payer) wait for the statement; cash entries are final. */
export function entryState(place: PlaceRow | null): 'estimated' | 'confirmed' {
  return place === null || STATEMENT_KINDS.has(place.kind) ? 'estimated' : 'confirmed';
}

export function cleanText(text: string, what: string, max: number): string {
  const t = text.trim().replaceAll(/\s+/gu, ' ');
  if (t.length === 0 || t.length > max) {
    throw new NettError('invalid_input', `${what} must be 1-${max} characters`);
  }
  return t;
}

export function merchantKey(merchant: string | undefined): string | null {
  if (merchant === undefined || merchant.trim() === '') return null;
  const key = normalizeMerchant(merchant);
  return key.length > 0 ? key.slice(0, 120) : null;
}

export async function assertProject(ctx: Ctx, projectId: string | null | undefined): Promise<void> {
  if (projectId === undefined || projectId === null) return;
  const rows = await ctx.tx<{ id: string }[]>`select id from nett.projects where id = ${projectId}`;
  if (rows.length === 0) throw new NettError('not_found', 'project not found');
}
