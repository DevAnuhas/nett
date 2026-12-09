/** Owner: planning builder. Places: accounts, people, categories, income sources, aliases. */
import { formatMoney } from '@nett/core/money.ts';
import { ACCOUNT_KINDS, ASSET_KINDS } from '@nett/core/types.ts';
import type { AccountKind } from '@nett/core/types.ts';
import type { Ctx } from './db.ts';
import { maybeOne, one } from './db.ts';
import type { AccountSummary, CreateAccountInput, PersonBalance } from './contracts.ts';
import { NettError } from './errors.ts';
import { aliasAllowedOn, describeAlias, maskNumber, normalizeAlias } from './planning/aliases.ts';
import { insertTransaction, sourceFor } from './planning/ledger.ts';
import { displayBalances, placeSummaries } from './planning/places.ts';
import { loadOwner, requirePlace, systemPlaceId } from './planning/rows.ts';
import type { PlaceRow } from './planning/rows.ts';
import {
  assertInstitution,
  createAccountSchema,
  parseInput,
  updateAccountSchema,
} from './planning/validate.ts';
import type { ValidCreateAccount } from './planning/validate.ts';

type Alias = NonNullable<CreateAccountInput['aliases']>[number];

const SPENDABLE_KINDS: ReadonlySet<AccountKind> = new Set(['bank', 'cash', 'wallet']);
const STARTING_BALANCE_KINDS: ReadonlySet<AccountKind> = new Set(ASSET_KINDS);
/** Places whose balance must be zero before they can be archived (money and debts would vanish). */
const MUST_BE_SETTLED: ReadonlySet<AccountKind> = new Set([...ASSET_KINDS, 'person']);
const KNOWN_KINDS: ReadonlySet<string> = new Set(ACCOUNT_KINDS);

/**
 * A new place's spending-money switch (D-129): on for bank accounts, cash and wallets unless asked
 * otherwise. Only a setting that differs from that default is the person's own choice; then making
 * the account the savings destination leaves it alone (plan-write.ts setSavings).
 */
export function spendableOnCreate(
  kind: AccountKind,
  requested?: boolean,
): { isSpendable: boolean; chosen: boolean } {
  const byDefault = SPENDABLE_KINDS.has(kind);
  const isSpendable = requested ?? byDefault;
  return { isSpendable, chosen: isSpendable !== byDefault };
}

function assertKinds(kinds: readonly AccountKind[]): void {
  for (const kind of kinds) {
    if (!KNOWN_KINDS.has(kind)) throw new NettError('invalid_input', `Unknown place kind: ${kind}`);
  }
}

export async function listAccounts(
  ctx: Ctx,
  opts?: { kinds?: AccountKind[]; includeArchived?: boolean },
): Promise<AccountSummary[]> {
  if (opts?.kinds) assertKinds(opts.kinds);
  return placeSummaries(ctx, { kinds: opts?.kinds, includeArchived: opts?.includeArchived === true });
}

/** Money places (bank, card, cash, wallet, investment) with balances + verification chips. */
export async function getBalances(ctx: Ctx): Promise<AccountSummary[]> {
  return placeSummaries(ctx, { kinds: ASSET_KINDS, includeArchived: false });
}

async function summaryOf(ctx: Ctx, id: string): Promise<AccountSummary> {
  return one(await placeSummaries(ctx, { ids: [id], includeArchived: true }), 'place');
}

/** Same kind + same name (case-insensitive) among active places would be ambiguous everywhere. */
async function assertNameFree(
  ctx: Ctx,
  kind: AccountKind,
  name: string,
  exceptId: string | null,
): Promise<void> {
  const clash = maybeOne(
    await ctx.tx<{ id: string }[]>`
      select id from nett.accounts
      where kind = ${kind} and lower(name) = lower(${name}) and archived_at is null
        and (${exceptId}::uuid is null or id <> ${exceptId}::uuid)`,
  );
  if (clash) throw new NettError('conflict', `You already have a ${kind} place called ${name}`);
}

function checkCreateRules(input: ValidCreateAccount): void {
  const isAsset = (ASSET_KINDS as readonly AccountKind[]).includes(input.kind);
  if (isAsset && input.currency === undefined) {
    throw new NettError('invalid_input', `A ${input.kind} place needs a currency`);
  }
  assertInstitution(input.kind, input.bankCode);
  if (input.isSpendable === true && !SPENDABLE_KINDS.has(input.kind)) {
    throw new NettError('invalid_input', 'Only bank accounts, cash and wallets count toward Safe to spend');
  }
  if (input.startingBalanceMinor !== undefined && !STARTING_BALANCE_KINDS.has(input.kind)) {
    throw new NettError(
      'invalid_input',
      'Only money places (bank, card, cash, wallet, investment) take a starting balance',
    );
  }
}

async function postStartingBalance(
  ctx: Ctx,
  placeId: string,
  amountMinor: number,
  currency: string,
): Promise<void> {
  const { today } = await loadOwner(ctx);
  const opening = await systemPlaceId(ctx, 'opening_balances');
  // Estimated: the first imported statement replaces it with the real opening balance (§5.2 step 6).
  await insertTransaction(ctx, {
    kind: 'opening_balance',
    state: 'estimated',
    source: sourceFor(ctx.actor.type),
    purchaseDate: today,
    description: 'Starting balance',
    lines: [
      { accountId: placeId, amountMinor, currency },
      { accountId: opening, amountMinor: -amountMinor, currency },
    ],
  });
}

export async function createAccount(ctx: Ctx, input: CreateAccountInput): Promise<AccountSummary> {
  const valid = parseInput(createAccountSchema, input, 'place');
  checkCreateRules(valid);
  await assertNameFree(ctx, valid.kind, valid.name, null);
  const spendable = spendableOnCreate(valid.kind, valid.isSpendable);
  const { id } = one(
    await ctx.tx<{ id: string }[]>`
      insert into nett.accounts (kind, name, currency, bank_code, number_masked, is_spendable, spendable_chosen,
                                 icon, sort_order)
      values (${valid.kind}, ${valid.name}, ${valid.currency ?? null}, ${valid.bankCode ?? null},
              ${valid.numberMasked === undefined ? null : maskNumber(valid.numberMasked)}, ${spendable.isSpendable},
              ${spendable.chosen}, ${valid.icon ?? null},
              (select coalesce(max(sort_order), 0) + 1 from nett.accounts where kind = ${valid.kind}
                 and system_role is null))
      returning id`,
  );
  const place = await requirePlace(ctx, id, { what: 'place' });
  await addAliases(ctx, place, valid.aliases ?? []);
  if (
    valid.startingBalanceMinor !== undefined &&
    valid.startingBalanceMinor !== 0 &&
    valid.currency !== undefined
  ) {
    await postStartingBalance(ctx, id, valid.startingBalanceMinor, valid.currency);
  }
  return summaryOf(ctx, id);
}

export async function updateAccount(
  ctx: Ctx,
  id: string,
  patch: Partial<Pick<CreateAccountInput, 'name' | 'icon' | 'isSpendable' | 'numberMasked' | 'bankCode'>>,
): Promise<AccountSummary> {
  const valid = parseInput(updateAccountSchema, patch, 'change');
  const place = await requirePlace(ctx, id, { what: 'place', allowArchived: true });
  assertInstitution(place.kind, valid.bankCode);
  if (valid.isSpendable !== undefined && valid.isSpendable && !SPENDABLE_KINDS.has(place.kind)) {
    throw new NettError('invalid_input', 'Only bank accounts, cash and wallets count toward Safe to spend');
  }
  if (valid.name !== undefined) await assertNameFree(ctx, place.kind, valid.name, place.id);
  await ctx.tx`
    update nett.accounts set
      name = coalesce(${valid.name ?? null}, name),
      icon = coalesce(${valid.icon ?? null}, icon),
      is_spendable = coalesce(${valid.isSpendable ?? null}::boolean, is_spendable),
      -- Setting the switch is the person's choice: the savings destination no longer overrides it.
      spendable_chosen = spendable_chosen or ${valid.isSpendable !== undefined}::boolean,
      number_masked = coalesce(${valid.numberMasked === undefined ? null : maskNumber(valid.numberMasked)}, number_masked),
      bank_code = coalesce(${valid.bankCode ?? null}, bank_code)
    where id = ${place.id}`;
  return summaryOf(ctx, place.id);
}

/**
 * Archives a place (hidden, history kept). Refused for system places and for money places or
 * people whose balance is not zero in every currency. Archiving twice is a no-op.
 */
export async function archiveAccount(ctx: Ctx, id: string): Promise<void> {
  const place = await requirePlace(ctx, id, { what: 'place', allowArchived: true });
  if (place.archived) return;
  if (place.systemRole !== null) {
    throw new NettError('invalid_input', `${place.name} is built in and can't be archived`);
  }
  if (MUST_BE_SETTLED.has(place.kind)) {
    const summary = await summaryOf(ctx, place.id);
    const open = summary.balances.filter((b) => b.minor !== 0);
    if (open.length > 0) {
      const amounts = open.map((b) => formatMoney(b)).join(' and ');
      const fix =
        place.kind === 'person' ? 'Settle up first.' : 'Move the money out or record the real balance first.';
      throw new NettError('invalid_input', `${place.name} still has a balance of ${amounts}. ${fix}`, {
        balances: open,
      });
    }
  }
  await ctx.tx`update nett.accounts set archived_at = ${ctx.now} where id = ${place.id} and archived_at is null`;
}

/**
 * Adds routing aliases (normalised) in one statement. An alias already on this place is a no-op;
 * one that names another place is a conflict.
 */
async function addAliases(ctx: Ctx, place: PlaceRow, aliases: readonly Alias[]): Promise<void> {
  const wanted = new Map<string, { kind: Alias['kind']; value: string }>();
  for (const alias of aliases) {
    if (!aliasAllowedOn(alias.kind, place.kind)) {
      throw new NettError(
        'invalid_input',
        `A ${alias.kind.replaceAll('_', ' ')} can't be added to ${place.name}`,
      );
    }
    const value = normalizeAlias(alias.kind, alias.value);
    wanted.set(`${alias.kind}:${value}`, { kind: alias.kind, value });
  }
  if (wanted.size === 0) return;
  const list = [...wanted.values()];
  const kinds = list.map((a) => a.kind);
  const values = list.map((a) => a.value);
  const taken = await ctx.tx<{ account_id: string; name: string; kind: Alias['kind']; value: string }[]>`
    select al.account_id, a.name, al.kind, al.value
    from nett.account_aliases al join nett.accounts a on a.id = al.account_id
    join unnest(${kinds}::text[], ${values}::text[]) as w(kind, value) on w.kind = al.kind and w.value = al.value
    -- Card endings / account numbers are unique per bank (two banks can share 4 digits); payee
    -- patterns are unique per owner. Mirrors index account_aliases_scope_uq.
    where al.kind = 'payee_pattern' or coalesce(a.bank_code, '') = coalesce(${place.bankCode}::text, '')`;
  const elsewhere = taken.find((t) => t.account_id !== place.id);
  if (elsewhere) {
    throw new NettError(
      'conflict',
      `The ${describeAlias(elsewhere.kind, elsewhere.value)} already belongs to ${elsewhere.name}`,
    );
  }
  const fresh = list.filter((a) => !taken.some((t) => t.kind === a.kind && t.value === a.value));
  if (fresh.length === 0) return;
  await ctx.tx`
    insert into nett.account_aliases (account_id, kind, value)
    select ${place.id}, w.kind, w.value
    from unnest(${fresh.map((a) => a.kind)}::text[], ${fresh.map((a) => a.value)}::text[]) as w(kind, value)`;
}

/** Adds one routing alias to a place: normalised; no-op if already there; conflict if another place has it. */
export async function addAlias(ctx: Ctx, accountId: string, alias: Alias): Promise<void> {
  const place = await requirePlace(ctx, accountId, { what: 'place', allowArchived: true });
  await addAliases(ctx, place, [alias]);
}

interface PersonRow {
  id: string;
  name: string;
  kind: AccountKind;
  currency: string | null;
  balances: { currency: string; minor: string }[];
  last_activity: string | null;
}

/** Active people with what they owe (+) or are owed (−) per currency, and their last activity. */
export async function getPeopleBalances(ctx: Ctx): Promise<PersonBalance[]> {
  const rows = await ctx.tx<PersonRow[]>`
    select a.id, a.name, a.kind, a.currency,
           coalesce((select json_agg(json_build_object('currency', b.currency, 'minor', b.balance_minor::text)
                                     order by b.currency)
                     from nett.account_balances b where b.account_id = a.id), '[]'::json) as balances,
           (select max(t.purchase_date)::text from nett.ledger_lines l
              join nett.transactions t on t.id = l.transaction_id
             where l.account_id = a.id and t.state <> 'void') as last_activity
    from nett.accounts a
    where a.kind = 'person' and a.archived_at is null
    order by lower(a.name), a.id`;
  return rows.map((r) => ({
    personId: r.id,
    name: r.name,
    balances: displayBalances(r, r.balances),
    lastActivity: r.last_activity,
  }));
}
