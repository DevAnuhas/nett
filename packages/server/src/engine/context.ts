/** Loads the classification + question context the planners need (rules, templates, history, people...). */
import { addDays, dateInZone } from '@nett/core/ledger/dates.ts';
import type { OptionPool } from '@nett/core/questions/index.ts';
import type { PlanContext } from '@nett/core/reconcile/index.ts';
import type { SharedBillTemplate } from '@nett/core/rules/index.ts';
import type { Money, Rule, RuleAction } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import { atmFeeConvention, parserByCode } from './parsers.ts';
import { moneyPlaces, placeCurrencies } from './places.ts';
import type { Places, Profile } from './places.ts';
import { toMinor, toMinorOrNull, toInstant } from './rows.ts';
import { actionFromLines } from './lines.ts';
import type { TxnLine } from './lines.ts';

export interface RuleDbRow {
  id: string;
  account_id: string | null;
  match_field: Rule['matchField'];
  match_op: Rule['matchOp'];
  pattern: string;
  direction: Rule['direction'];
  amount_min_minor: unknown;
  amount_max_minor: unknown;
  action: RuleAction;
  active: boolean;
  created_at: Date;
}

export function ruleFromRow(r: RuleDbRow): Rule {
  return {
    id: r.id,
    accountId: r.account_id,
    matchField: r.match_field,
    matchOp: r.match_op,
    pattern: r.pattern,
    direction: r.direction,
    amountMinMinor: toMinorOrNull(r.amount_min_minor),
    amountMaxMinor: toMinorOrNull(r.amount_max_minor),
    action: r.action,
    active: r.active,
    createdAt: toInstant(r.created_at),
  };
}

export async function loadActiveRules(ctx: Ctx, opts: { ownerOnly?: boolean } = {}): Promise<Rule[]> {
  const rows = await ctx.tx<RuleDbRow[]>`
    select id, account_id, match_field, match_op, pattern, direction, amount_min_minor, amount_max_minor, action,
           active, created_at
    from nett.rules where active and (${opts.ownerOnly !== true} or authored_by_owner)`;
  return rows.map((r) => ruleFromRow(r));
}

export async function loadTemplates(ctx: Ctx): Promise<SharedBillTemplate[]> {
  const rows = await ctx.tx<
    {
      id: string;
      name: string;
      match_pattern: string;
      account_id: string | null;
      my_category_account_id: string;
      my_weight: number;
      shares: { person_account_id: string; weight: number }[];
      active: boolean;
      authored_by_owner: boolean;
    }[]
  >`select id, name, match_pattern, account_id, my_category_account_id, my_weight, shares, active, authored_by_owner
    from nett.shared_bill_templates where active order by created_at, id`;
  return rows.map((t) => ({
    id: t.id,
    name: t.name,
    matchPattern: t.match_pattern,
    accountId: t.account_id,
    myCategoryId: t.my_category_account_id,
    myWeight: t.my_weight,
    shares: t.shares.map((s) => ({ personId: s.person_account_id, weight: s.weight })),
    active: t.active,
    authoredByOwner: t.authored_by_owner,
  }));
}

/** The last three classifications the owner taught Nett per merchant, most recent first. */
export async function loadHistory(
  ctx: Ctx,
  places: Places,
  merchants: readonly string[],
): Promise<Map<string, RuleAction[]>> {
  const unique = [...new Set(merchants.filter((m) => m.length > 0))];
  const history = new Map<string, RuleAction[]>();
  if (unique.length === 0) return history;
  const rows = await ctx.tx<
    { merchant: string; transaction_id: string; account_id: string; amount_minor: unknown; rn: unknown }[]
  >`
    with recent as (
      select t.id, t.merchant,
             row_number() over (partition by t.merchant order by t.purchase_date desc, t.created_at desc, t.id) as rn
      from nett.transactions t
      where t.merchant = any(${unique}) and t.state <> 'void'
        and t.classified_via in ('answer', 'entry', 'edit', 'rule', 'template')
        and (t.classified_via <> 'rule' or exists (
          select 1 from nett.rules r where r.id = t.rule_id and r.owner_id = t.owner_id
            and r.authored_by_owner))
        and not exists (
          select 1 from nett.ledger_lines l join nett.accounts a on a.id = l.account_id
          where l.transaction_id = t.id
            and a.system_role in ('uncategorised', 'unidentified'))
    )
    select r.merchant, r.id as transaction_id, l.account_id, l.amount_minor, r.rn
    from recent r join nett.ledger_lines l on l.transaction_id = r.id
    where r.rn <= 3
    order by r.merchant, r.rn, l.position`;
  const byTxn = new Map<string, { merchant: string; rn: number; lines: TxnLine[] }>();
  for (const r of rows) {
    const entry = byTxn.get(r.transaction_id) ?? { merchant: r.merchant, rn: toMinor(r.rn), lines: [] };
    const place = places.byId.get(r.account_id);
    if (place) {
      entry.lines.push({
        accountId: place.id,
        kind: place.kind,
        systemRole: place.systemRole,
        amount: toMinor(r.amount_minor),
      });
    }
    byTxn.set(r.transaction_id, entry);
  }
  for (const entry of [...byTxn.values()].toSorted((a, b) => a.rn - b.rn)) {
    const action = actionFromLines(entry.lines);
    if (action === null) continue;
    const list = history.get(entry.merchant) ?? [];
    list.push(action);
    history.set(entry.merchant, list);
  }
  return history;
}

interface IncomeProfileRow {
  account_id: string;
  is_salary: boolean;
  payer_pattern: string | null;
  expected_minor: unknown;
  expected_day: number | null;
}

/** Old owner decisions still inform the veto; only usable destinations can file new money. */
function destinationAvailable(places: Places, action: RuleAction): boolean {
  const active = (id: string) => places.byId.get(id)?.archived === false;
  switch (action.type) {
    case 'categorize': {
      return active(action.categoryId);
    }
    case 'person': {
      return active(action.personId);
    }
    case 'split': {
      return active(action.categoryId) && action.shares.every((share) => active(share.personId));
    }
    case 'transfer': {
      return active(action.toAccountId);
    }
    case 'income': {
      return active(action.incomeAccountId);
    }
    case 'tag': {
      return true;
    }
    default: {
      return false;
    }
  }
}

/**
 * The largest salary seen (credits to a salary income place, base currency) or expected (salary
 * profiles); null when neither is known. Money in far above it is more likely a sale (§6.1).
 */
async function largestSalary(
  ctx: Ctx,
  profiles: readonly IncomeProfileRow[],
  baseCurrency: string,
): Promise<Money | null> {
  const [seen] = await ctx.tx<{ largest: unknown }[]>`
    select max(-l.amount_minor)::bigint as largest
    from nett.ledger_lines l
    join nett.income_profiles ip on ip.account_id = l.account_id and ip.is_salary
    join nett.transactions t on t.id = l.transaction_id and t.state <> 'void'
    where l.amount_minor < 0 and l.currency = ${baseCurrency}`;
  const amounts = [
    toMinorOrNull(seen?.largest) ?? 0,
    ...profiles.filter((p) => p.is_salary).map((p) => toMinorOrNull(p.expected_minor) ?? 0),
  ];
  const largest = Math.max(...amounts);
  return largest > 0 ? { minor: largest, currency: baseCurrency } : null;
}

/** Days (today included) behind "your most used category", a spending question's weak guess. */
export const MOST_USED_DAYS = 90;

/** The spending category with the most transactions over the last 90 days (ties: by name). */
async function mostUsedCategory(ctx: Ctx, profile: Profile): Promise<string | null> {
  const today = dateInZone(ctx.now, profile.timeZone);
  const [row] = await ctx.tx<{ account_id: string }[]>`
    select l.account_id
    from nett.ledger_lines l
    join nett.accounts a on a.id = l.account_id and a.kind = 'expense' and a.system_role is null and a.archived_at is null
    join nett.transactions t on t.id = l.transaction_id and t.state <> 'void'
    where t.purchase_date between ${addDays(today, 1 - MOST_USED_DAYS)}::date and ${today}::date
    group by l.account_id, a.name
    order by count(distinct l.transaction_id) desc, a.name
    limit 1`;
  return row?.account_id ?? null;
}

/** Options for questions: categories by use, people, own money places, income sources (salary first). */
async function loadPool(
  ctx: Ctx,
  places: Places,
  profiles: readonly IncomeProfileRow[],
  profile: Profile,
): Promise<{ pool: OptionPool; owed: Map<string, number> }> {
  const [balances, salary, favourite] = await Promise.all([
    ctx.tx<{ account_id: string; balance_minor: unknown }[]>`
      select b.account_id, b.balance_minor from nett.account_balances b
      join nett.accounts a on a.id = b.account_id where a.kind = 'person'`,
    largestSalary(ctx, profiles, profile.baseCurrency),
    mostUsedCategory(ctx, profile),
  ]);
  const owed = new Map(balances.map((b) => [b.account_id, toMinor(b.balance_minor)]));
  const salaryIds = new Set(profiles.filter((p) => p.is_salary).map((p) => p.account_id));
  const live = places.list.filter((p) => !p.archived);
  return {
    owed,
    pool: {
      categories: live
        .filter((p) => p.kind === 'expense' && p.systemRole === null)
        .toSorted((a, b) => b.uses - a.uses)
        .map((p) => ({ id: p.id, name: p.name })),
      people: live
        .filter((p) => p.kind === 'person')
        .map((p) => ({ id: p.id, name: p.name, owesMeMinor: owed.get(p.id) ?? 0 })),
      ownPlaces: moneyPlaces(places).map((p) => ({ id: p.id, name: p.name, kind: p.kind })),
      incomeSources: live
        .filter((p) => p.kind === 'income')
        .toSorted((a, b) => Number(salaryIds.has(b.id)) - Number(salaryIds.has(a.id)))
        .map((p) => ({ id: p.id, name: p.name, role: p.systemRole })),
      largestSalary: salary,
      mostUsedCategoryId: favourite,
    },
  };
}

export async function loadPlanContext(
  ctx: Ctx,
  opts: { places: Places; profile: Profile; bankCode: string | null; merchants: readonly string[] },
): Promise<PlanContext> {
  const { places } = opts;
  const profiles = await ctx.tx<IncomeProfileRow[]>`
    select p.account_id, p.is_salary, p.payer_pattern, p.expected_minor, p.expected_day
    from nett.income_profiles p join nett.accounts a on (a.owner_id, a.id) = (p.owner_id, p.account_id)
    where a.archived_at is null and a.kind = 'income'`;
  const [rules, templates, history, { pool, owed }, aliases, learned] = await Promise.all([
    loadActiveRules(ctx),
    loadTemplates(ctx),
    loadHistory(ctx, places, opts.merchants),
    loadPool(ctx, places, profiles, opts.profile),
    ctx.tx<
      {
        account_id: string;
        kind: 'card_last4' | 'account_number' | 'account_suffix' | 'payee_pattern';
        value: string;
      }[]
    >`
      select account_id, kind, value from nett.account_aliases order by created_at, id`,
    opts.bankCode === null
      ? Promise.resolve([])
      : ctx.tx<{ remainder_minor: unknown; decision: 'split_fee' | 'no_fee' }[]>`
          select remainder_minor, decision from nett.fee_patterns where bank_code = ${opts.bankCode} and kind = 'atm_folded'`,
  ]);
  const aliasesOf = (id: string) =>
    aliases.filter((a) => a.account_id === id).map((a) => ({ kind: a.kind, value: a.value }));
  const filingHistory = new Map(
    [...history].filter(([, actions]) => actions.every((action) => destinationAvailable(places, action))),
  );
  const filingRules = rules.filter(({ action }) => destinationAvailable(places, action));
  // D-075 preserves archived people in an existing shared-bill template.
  const filingTemplates = templates.filter(
    ({ myCategoryId, shares }) =>
      places.byId.get(myCategoryId)?.archived === false &&
      shares.every(({ personId }) => places.byId.get(personId)?.kind === 'person'),
  );
  const convention = atmFeeConvention(parserByCode(opts.bankCode));
  return {
    env: { thresholdMajor: opts.profile.thresholdMajor },
    pool,
    classify: {
      rules: filingRules,
      templates: filingTemplates,
      history: filingHistory,
      placeCurrencies: placeCurrencies(places),
    },
    people: places.list
      .filter((p) => p.kind === 'person' && !p.archived)
      .map((p) => ({
        id: p.id,
        name: p.name,
        payeePatterns: aliasesOf(p.id)
          .filter((a) => a.kind === 'payee_pattern')
          .map((a) => a.value),
        owedMinor: owed.get(p.id) ?? 0,
      })),
    incomeProfiles: profiles.map((p) => ({
      accountId: p.account_id,
      name: places.byId.get(p.account_id)?.name ?? 'Income',
      payerPattern: p.payer_pattern,
      expectedMinor: toMinorOrNull(p.expected_minor),
      expectedDay: p.expected_day,
    })),
    ownPlaces: moneyPlaces(places).map((p) => ({
      id: p.id,
      name: p.name,
      kind: p.kind,
      aliases: aliasesOf(p.id),
    })),
    fees: {
      dispenseUnitMinor: convention?.dispenseUnitMinor ?? null,
      knownRemaindersMinor: convention?.knownFeeRemaindersMinor ?? [],
      learned: learned.map((l) => ({ remainderMinor: toMinor(l.remainder_minor), decision: l.decision })),
    },
  };
}
