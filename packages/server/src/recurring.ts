import { dateInZone } from '@nett/core/ledger/dates.ts';
import { addMonths } from '@nett/core/planning/dates.ts';
import type { ConfirmedCharge } from '@nett/core/planning/bills.ts';
import { detectRecurringCharges, detectRecurringSeries } from '@nett/core/recurring.ts';
import type { ChargeCadence, ChargeObservation, RecurringChargePattern } from '@nett/core/recurring.ts';
import type { Ctx } from './db.ts';
import { NettError } from './errors.ts';
import { advisoryLock, loadProfile } from './engine/places.ts';
import { sha256Hex } from './platform/tokens.ts';

interface ObservationRow {
  id: string;
  merchant: string;
  purchase_date: string;
  description: string;
  amount_minor: number;
  currency: string;
}

export interface RecurringEvidence {
  id: string;
  date: string;
}

export interface RecurringSuggestion extends RecurringChargePattern {
  seriesId: string;
  evidenceVersion: string;
}

export interface ConfirmedRecurringCharge extends Omit<RecurringSuggestion, 'nextExpected'> {
  nextExpected: string | null;
}

export interface RecurringCharges {
  suggestions: RecurringSuggestion[];
  confirmed: ConfirmedRecurringCharge[];
}

interface SavedCharge {
  series_key: string;
  merchant_key: string;
  amount_minor: number;
  currency: string;
  cadence: ChargeCadence;
  evidence: RecurringEvidence[];
  status: 'confirmed' | 'dismissed';
}

async function version(evidence: readonly RecurringEvidence[]): Promise<string> {
  return sha256Hex(JSON.stringify(evidence.map(({ id, date }) => [id, date])));
}

async function seriesKey(pattern: RecurringChargePattern): Promise<string> {
  return sha256Hex(
    JSON.stringify([pattern.merchant, pattern.amount.currency, pattern.amount.minor, pattern.cadence]),
  );
}

async function identify(pattern: RecurringChargePattern): Promise<RecurringSuggestion> {
  const [seriesId, evidenceVersion] = await Promise.all([seriesKey(pattern), version(pattern.evidence)]);
  return { ...pattern, seriesId, evidenceVersion };
}

/** The cleared statement purchases detection reads, and the owner's today. */
async function loadObservations(ctx: Ctx): Promise<{ today: string; observations: ChargeObservation[] }> {
  const profile = await loadProfile(ctx);
  const today = dateInZone(ctx.now, profile.timeZone);
  const rows = await ctx.tx<ObservationRow[]>`
    select t.id, t.merchant, min(r.txn_date)::text as purchase_date,
      concat(min(r.description), ' ', t.description) as description,
      (-sum(l.amount_minor))::bigint as amount_minor, btrim(l.currency) as currency
    from nett.transactions t
    join nett.ledger_lines l on (l.owner_id, l.transaction_id) = (t.owner_id, t.id)
    join nett.accounts a on (a.owner_id, a.id) = (l.owner_id, l.account_id)
    join nett.statement_rows r on (r.owner_id, r.id) = (l.owner_id, l.statement_row_id)
    where t.kind = 'purchase' and t.state = 'confirmed' and t.posted_date is not null and t.merchant is not null
      and r.txn_date between ${addMonths(today, -39)} and ${today}
      and a.kind in ('bank', 'credit_card') and l.amount_minor < 0
      and l.clear_state = 'cleared' and l.statement_row_id is not null
      and not exists (
        select 1 from nett.transaction_links link join nett.transactions refund
          on (refund.owner_id, refund.id) = (link.owner_id, link.from_transaction_id)
        where (link.owner_id, link.to_transaction_id) = (t.owner_id, t.id)
          and link.kind = 'refund_of' and refund.state <> 'void'
      ) and not exists (
        select 1 from nett.transaction_links link where link.kind = 'duplicate_of'
          and (link.owner_id, link.from_transaction_id) = (t.owner_id, t.id)
      )
    group by t.id, l.currency
    having count(*) = 1
    order by min(r.txn_date) desc, t.id limit 15000`;
  const observations = rows.map((row) => ({
    id: row.id,
    date: row.purchase_date,
    merchant: row.merchant,
    description: row.description,
    amount: { minor: row.amount_minor, currency: row.currency },
  }));
  return { today, observations };
}

/** The series a person can confirm or has confirmed while current: the recurring API's patterns. */
async function loadPatterns(ctx: Ctx): Promise<RecurringSuggestion[]> {
  const { today, observations } = await loadObservations(ctx);
  return Promise.all(detectRecurringCharges(observations, today).map(async (pattern) => identify(pattern)));
}

async function savedCharges(ctx: Ctx): Promise<SavedCharge[]> {
  return ctx.tx<SavedCharge[]>`select series_key, merchant_key, amount_minor, btrim(currency) as currency,
      cadence, evidence, status from nett.recurring_charges order by decided_at desc, series_key`;
}

/** Confirmed series with detection's current pattern; a series it no longer sees has no next estimate. */
async function confirmedFrom(
  saved: readonly SavedCharge[],
  patterns: readonly RecurringSuggestion[],
): Promise<ConfirmedRecurringCharge[]> {
  const byId = new Map(patterns.map((p) => [p.seriesId, p]));
  return Promise.all(
    saved
      .filter((s) => s.status === 'confirmed')
      .map(async (s) => {
        const current = byId.get(s.series_key);
        if (current !== undefined) return current;
        return {
          seriesId: s.series_key,
          merchant: s.merchant_key,
          amount: { minor: s.amount_minor, currency: s.currency },
          cadence: s.cadence,
          evidence: s.evidence,
          evidenceVersion: await version(s.evidence),
          nextExpected: null,
        };
      }),
  );
}

export async function listRecurringCharges(ctx: Ctx): Promise<RecurringCharges> {
  const [patterns, saved] = await Promise.all([loadPatterns(ctx), savedCharges(ctx)]);
  const decided = new Set(saved.map((s) => s.series_key));
  return {
    suggestions: patterns.filter((pattern) => !decided.has(pattern.seriesId)),
    confirmed: await confirmedFrom(saved, patterns),
  };
}

/**
 * The confirmed series as Safe to spend reads them (D-129): current (the next estimate), lapsed
 * (the estimate it missed, which the recurring API shows as no next estimate) or unseen, and the
 * transaction detection last saw it paid in. Detection reads the statement history, so it runs
 * only when something is confirmed.
 */
export async function confirmedRecurringCharges(ctx: Ctx): Promise<ConfirmedCharge[]> {
  const saved = await savedCharges(ctx);
  const confirmed = saved.filter((s) => s.status === 'confirmed');
  if (confirmed.length === 0) return [];
  const { today, observations } = await loadObservations(ctx);
  const detected = detectRecurringSeries(observations, today);
  const keys = await Promise.all(detected.map(async (series) => seriesKey(series)));
  const byKey = new Map(detected.map((series, i) => [keys[i], series]));
  return confirmed.map((s) => {
    const series = byKey.get(s.series_key);
    return {
      seriesId: s.series_key,
      merchant: s.merchant_key,
      amount: { minor: s.amount_minor, currency: s.currency },
      cadence: s.cadence,
      nextExpected: series !== undefined && !series.lapsed ? series.nextExpected : null,
      lateSince: series?.lapsed === true ? series.nextExpected : null,
      lastPaidId: series?.evidence.at(-1)?.id ?? null,
    };
  });
}

export async function decideRecurringCharge(
  ctx: Ctx,
  input: {
    seriesId: string;
    evidenceVersion: string;
    decision: 'confirmed' | 'dismissed';
  },
): Promise<void> {
  const { seriesId, evidenceVersion, decision } = input;
  await advisoryLock(ctx, `nett.recurring:${ctx.userId}:${seriesId}`);
  const [saved] = await ctx.tx<Pick<SavedCharge, 'status' | 'evidence'>[]>`
    select status, evidence from nett.recurring_charges where series_key = ${seriesId}`;
  if (saved !== undefined) {
    if (saved.status === decision && (await version(saved.evidence)) === evidenceVersion) return;
    throw new NettError(
      'conflict',
      'This recurring charge was already reviewed. Refresh to see the decision.',
    );
  }
  const patterns = await loadPatterns(ctx);
  const pattern = patterns.find((candidate) => candidate.seriesId === seriesId);
  if (pattern === undefined || pattern.evidenceVersion !== evidenceVersion) {
    throw new NettError('conflict', 'The charges changed. Review the latest evidence.');
  }
  await ctx.tx`
    insert into nett.recurring_charges (series_key, merchant_key, amount_minor, currency, cadence, evidence, status, decided_at)
    values (${seriesId}, ${pattern.merchant}, ${pattern.amount.minor}, ${pattern.amount.currency}, ${pattern.cadence},
      ${ctx.tx.json(pattern.evidence)}, ${decision}, ${ctx.now})`;
}
