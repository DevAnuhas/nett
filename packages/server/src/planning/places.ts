/** Place read models: balances per currency and the statement verification chip (§3.4). */
import { ASSET_KINDS, STATEMENT_KINDS } from '@nett/core/types.ts';
import type { AccountKind, Currency, Money } from '@nett/core/types.ts';
import type { AccountSummary, AccountVerification } from '../contracts.ts';
import type { Ctx } from '../db.ts';
import { placeFromRow, toMinor } from './rows.ts';
import type { PlaceRow } from './rows.ts';

export interface PlaceFilter {
  ids?: readonly string[];
  kinds?: readonly AccountKind[];
  includeArchived: boolean;
}

interface BalanceJson {
  currency: string;
  minor: string;
}

const isAssetKind = (kind: AccountKind): boolean => (ASSET_KINDS as readonly AccountKind[]).includes(kind);
const isStatementKind = (kind: AccountKind): boolean =>
  (STATEMENT_KINDS as readonly AccountKind[]).includes(kind);

/**
 * Balances as shown: money places always show their own currency (0 when nothing moved yet);
 * other places list only non-zero currencies (a settled person shows none).
 */
export function displayBalances(
  place: Pick<PlaceRow, 'kind' | 'currency'>,
  raw: readonly BalanceJson[],
): Money[] {
  const balances = raw
    .map((b) => ({ currency: b.currency, minor: toMinor(b.minor) }))
    .filter((b) => b.minor !== 0 || (isAssetKind(place.kind) && b.currency === place.currency));
  if (
    isAssetKind(place.kind) &&
    place.currency !== null &&
    !balances.some((b) => b.currency === place.currency)
  ) {
    balances.push({ currency: place.currency, minor: 0 });
  }
  return balances.toSorted((a, b) => a.currency.localeCompare(b.currency));
}

interface VerificationRow {
  account_id: string;
  as_of: string | null;
  balance: string | null;
  currency: string | null;
  pending_count: number;
  since_after: string | null;
  since_any: string | null;
  balance_known: boolean;
}

async function verifications(ctx: Ctx, ids: readonly string[]): Promise<Map<string, AccountVerification>> {
  if (ids.length === 0) return new Map();
  const rows = await ctx.tx<VerificationRow[]>`
    with pending as (
      select l.account_id, t.purchase_date
      from nett.ledger_lines l
      join nett.transactions t on t.id = l.transaction_id
      where l.account_id = any(${[...ids]}::uuid[]) and l.clear_state = 'pending' and t.state <> 'void'
    )
    select a.id as account_id, c.as_of::text as as_of, c.balance_minor::text as balance, c.currency,
           (select count(*)::int from pending p where p.account_id = a.id) as pending_count,
           (select min(p.purchase_date)::text from pending p
             where p.account_id = a.id and (c.as_of is null or p.purchase_date > c.as_of)) as since_after,
           (select min(p.purchase_date)::text from pending p where p.account_id = a.id) as since_any,
           -- Anchored: a checkpoint, an opening line (first import), or a typed starting balance.
           (c.as_of is not null
             or exists (select 1 from nett.ledger_lines l join nett.transactions t on t.id = l.transaction_id
                        where l.account_id = a.id and t.state <> 'void'
                          and (l.clear_state = 'opening' or t.kind = 'opening_balance'))) as balance_known
    from nett.accounts a
    left join nett.latest_checkpoints c on c.account_id = a.id
    where a.id = any(${[...ids]}::uuid[])`;
  return new Map(
    rows.map((r) => [
      r.account_id,
      {
        verifiedAsOf: r.as_of,
        verifiedBalance:
          r.balance === null || r.currency === null
            ? null
            : { minor: toMinor(r.balance), currency: r.currency },
        pendingCount: r.pending_count,
        // Earliest pending purchase after the checkpoint; if every pending line predates it (a
        // purchase that posts after the period end), the earliest pending one.
        estimatedSince: r.since_after ?? r.since_any,
        balanceKnown: r.balance_known,
      },
    ]),
  );
}

interface SummaryRow {
  id: string;
  kind: AccountKind;
  name: string;
  currency: Currency | null;
  bank_code: string | null;
  number_masked: string | null;
  system_role: PlaceRow['systemRole'];
  is_spendable: boolean;
  icon: string | null;
  archived: boolean;
  balances: BalanceJson[];
  last_counted_on: string | null;
  value_as_of: string | null;
}

/** Places matching the filter, in display order, with balances and verification chips. */
export async function placeSummaries(ctx: Ctx, filter: PlaceFilter): Promise<AccountSummary[]> {
  const ids = filter.ids === undefined ? null : [...filter.ids];
  const kinds = filter.kinds === undefined ? null : [...filter.kinds];
  const rows = await ctx.tx<SummaryRow[]>`
    select a.id, a.kind, a.name, a.currency, a.bank_code, a.number_masked, a.system_role, a.is_spendable,
           a.icon, a.archived_at is not null as archived,
           coalesce((select json_agg(json_build_object('currency', b.currency, 'minor', b.balance_minor::text)
                                     order by b.currency)
                     from nett.account_balances b where b.account_id = a.id), '[]'::json) as balances,
           -- Cash: the day of the latest count, in the owner's time zone.
           case when a.kind = 'cash' then
             (select (max(cc.counted_at) at time zone coalesce(
                       (select p.timezone from nett.profiles p where p.owner_id = a.owner_id), 'Asia/Colombo'))::date::text
              from nett.cash_counts cc where cc.account_id = a.id)
           end as last_counted_on,
           -- Investments: how old the shown value is. Per open holding, the latest MMF price or a
           -- manual asset's valuation date (a fixed deposit's value follows from its terms, so it has
           -- none); with several holdings, the oldest of those dates (the stalest part).
           case when a.kind = 'investment' then
             (select min(dated.d)::text from (
                select case h.kind
                         when 'mmf' then (select max(hp.as_of) from nett.holding_prices hp where hp.holding_id = h.id)
                         when 'manual_asset' then h.valued_on
                       end as d
                from nett.holdings h where h.account_id = a.id and h.closed_at is null) dated
              where dated.d is not null)
           end as value_as_of
    from nett.accounts a
    where (${ids}::uuid[] is null or a.id = any(${ids}::uuid[]))
      and (${kinds}::text[] is null or a.kind::text = any(${kinds}::text[]))
      and (${filter.includeArchived} or a.archived_at is null)
    order by a.sort_order, a.name, a.id`;
  const chips = await verifications(
    ctx,
    rows.filter((r) => isStatementKind(r.kind)).map((r) => r.id),
  );
  return rows.map((r) => {
    const place = placeFromRow(r);
    return {
      id: place.id,
      kind: place.kind,
      name: place.name,
      currency: place.currency,
      bankCode: place.bankCode,
      numberMasked: place.numberMasked,
      systemRole: place.systemRole,
      isSpendable: place.isSpendable,
      icon: place.icon,
      archived: place.archived,
      balances: displayBalances(place, r.balances),
      verification: chips.get(place.id) ?? null,
      lastCountedOn: r.last_counted_on,
      valueAsOf: r.value_as_of,
    };
  });
}
