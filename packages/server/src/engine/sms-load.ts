/** Loading what the SMS planner needs for one message (RLS-scoped reads only). */
import { addDays } from '@nett/core/ledger/dates.ts';
import type {
  ActionableSms,
  OpenAuth,
  PlanContext,
  RecentDecline,
  RecentPurchase,
  SmsPlanInput,
} from '@nett/core/reconcile/index.ts';
import { smsDate } from '@nett/core/reconcile/index.ts';
import type { BankParser, RatePpm } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import { loadPlanContext } from './context.ts';
import { loadClearing, loadPendingLines } from './import-load.ts';
import { currencyOf, STATEMENT_KINDS } from './places.ts';
import type { PlaceRow, Places, Profile } from './places.ts';
import { toDate, toInstant, toInstantOrNull, toMinor } from './rows.ts';

/** Default card rates until a statement teaches the real one (D-008): 346 LKR per USD incl. markup. */
export const DEFAULT_FX_PPM: Readonly<Record<string, RatePpm>> = { 'USD>LKR': 346_000_000 };
const WINDOW_MINUTES = 15;

async function fxRate(ctx: Ctx, from: string, to: string, placeId: string): Promise<RatePpm | null> {
  const [row] = await ctx.tx<{ rate_ppm: unknown }[]>`
    select rate_ppm from nett.fx_rates where from_currency = ${from} and to_currency = ${to}
    order by (account_id = ${placeId}) desc nulls last, observed_on desc, created_at desc limit 1`;
  return row ? toMinor(row.rate_ppm) : (DEFAULT_FX_PPM[`${from}>${to}`] ?? null);
}

function minutesAround(at: string): { from: Date; to: Date } {
  const t = new Date(at).getTime();
  return { from: new Date(t - WINDOW_MINUTES * 60_000), to: new Date(t + WINDOW_MINUTES * 60_000) };
}

async function recentDeclines(ctx: Ctx, at: string): Promise<RecentDecline[]> {
  const w = minutesAround(at);
  const rows = await ctx.tx<
    {
      id: string;
      account_id: string | null;
      merchant: string | null;
      amount_minor: unknown;
      currency: string | null;
      occurred_at: Date;
    }[]
  >`
    select id, account_id, merchant, amount_minor, currency, occurred_at from nett.sms_events
    where kind = 'declined' and resolution = 'none' and occurred_at between ${w.from} and ${w.to}`;
  return rows.map((r) => ({
    eventId: r.id,
    placeId: r.account_id,
    merchant: r.merchant,
    amount: { minor: toMinor(r.amount_minor ?? 0), currency: r.currency?.trim() ?? '' },
    occurredAt: toInstant(r.occurred_at),
  }));
}

async function recentPurchases(ctx: Ctx, at: string): Promise<RecentPurchase[]> {
  const w = minutesAround(at);
  const rows = await ctx.tx<
    {
      id: string;
      account_id: string;
      merchant: string | null;
      original_amount_minor: unknown;
      original_currency: string | null;
      amount_minor: unknown;
      currency: string;
      occurred_at: Date;
    }[]
  >`
    select t.id, l.account_id, t.merchant, t.original_amount_minor, t.original_currency, l.amount_minor, l.currency, t.occurred_at
    from nett.transactions t
    join nett.ledger_lines l on l.transaction_id = t.id
    join nett.accounts a on a.id = l.account_id and a.kind in ('bank', 'credit_card')
    where t.source = 'sms' and t.kind = 'purchase' and t.state <> 'void'
      and t.occurred_at between ${w.from} and ${w.to}`;
  return rows.map((r) => ({
    transactionId: r.id,
    placeId: r.account_id,
    merchant: r.merchant,
    amount:
      r.original_currency === null
        ? { minor: -toMinor(r.amount_minor), currency: r.currency.trim() }
        : { minor: toMinor(r.original_amount_minor), currency: r.original_currency.trim() },
    occurredAt: toInstant(r.occurred_at),
  }));
}

async function openAuths(ctx: Ctx, placeId: string, today: string): Promise<OpenAuth[]> {
  const rows = await ctx.tx<
    {
      id: string;
      merchant: string | null;
      description: string;
      amount_minor: unknown;
      currency: string;
      purchase_date: Date;
      occurred_at: Date | null;
    }[]
  >`
    select t.id, t.merchant, t.description, l.amount_minor, l.currency, t.purchase_date, t.occurred_at
    from nett.transactions t join nett.ledger_lines l on l.transaction_id = t.id
    where l.account_id = ${placeId} and l.clear_state = 'pending'
      and t.state = 'estimated' and t.kind = 'purchase' and t.source = 'sms'
      and not exists (select 1 from nett.bank_feed_events e where e.transaction_id = t.id)
      and t.purchase_date >= ${addDays(today, -7)}::date`;
  return rows.map((r) => ({
    transactionId: r.id,
    merchant: r.merchant,
    description: r.description,
    amount: { minor: -toMinor(r.amount_minor), currency: r.currency.trim() },
    date: toDate(r.purchase_date),
    occurredAt: toInstantOrNull(r.occurred_at),
  }));
}

/** Only the question settings: declines and cancellations never classify anything. */
function eventContext(profile: Profile): PlanContext {
  return {
    env: { thresholdMajor: profile.thresholdMajor },
    pool: { categories: [], people: [], ownPlaces: [], incomeSources: [] },
    classify: { rules: [], templates: [], history: new Map(), placeCurrencies: new Map() },
    people: [],
    incomeProfiles: [],
    ownPlaces: [],
    fees: { dispenseUnitMinor: null, knownRemaindersMinor: [], learned: [] },
  };
}

export interface SmsLoadArgs {
  places: Places;
  profile: Profile;
  parser: BankParser;
  parsed: ActionableSms;
  place: PlaceRow | null;
  originalId: string;
  receivedAt: string;
}

export async function loadSmsInput(ctx: Ctx, args: SmsLoadArgs): Promise<SmsPlanInput> {
  const { parsed, place, places, profile } = args;
  const base: SmsPlanInput = {
    parsed,
    bankCode: args.parser.bankCode,
    bankName: args.parser.displayName,
    receivedAt: args.receivedAt,
    timeZone: profile.timeZone,
    originalId: args.originalId,
    place:
      place === null
        ? null
        : {
            id: place.id,
            name: place.name,
            kind: place.kind,
            currency: currencyOf(place),
            bankCode: place.bankCode,
          },
    routeCandidates: places.list
      .filter((p) => STATEMENT_KINDS.has(p.kind) && !p.archived && p.bankCode === args.parser.bankCode)
      .map((p) => ({ id: p.id, name: p.name })),
    fxRatePpm: null,
    joinCandidates: [],
    clearing: [],
    openAuths: [],
    recentPurchases: [],
    recentDeclines: [],
    context: eventContext(profile),
  };
  if (parsed.type === 'declined') {
    return { ...base, recentPurchases: await recentPurchases(ctx, parsed.occurredAt) };
  }
  if (place === null) return base;
  if (parsed.type === 'cancelled') {
    return { ...base, openAuths: await openAuths(ctx, place.id, smsDate(base, args.receivedAt)) };
  }
  const currency = currencyOf(place);
  const fx =
    parsed.amount.currency === currency
      ? null
      : await fxRate(ctx, parsed.amount.currency, currency, place.id);
  const merchants = parsed.type === 'card_purchase' ? [parsed.merchant] : [];
  const context = await loadPlanContext(ctx, { places, profile, bankCode: args.parser.bankCode, merchants });
  const withContext = { ...base, fxRatePpm: fx, context };
  if (parsed.type === 'card_purchase') {
    const date = smsDate(base, parsed.occurredAt);
    const [joinCandidates, declines] = await Promise.all([
      loadPendingLines(ctx, places, {
        placeIds: [place.id],
        sources: ['manual', 'agent', 'photo'],
        from: addDays(date, -1),
        to: addDays(date, 2),
      }),
      recentDeclines(ctx, parsed.occurredAt),
    ]);
    return {
      ...withContext,
      joinCandidates: joinCandidates.filter((c) => c.state === 'estimated'),
      recentDeclines: declines,
    };
  }
  if (parsed.type === 'account_credit' || parsed.type === 'transfer_out') {
    return { ...withContext, clearing: await loadClearing(ctx, place.id) };
  }
  return withContext;
}
