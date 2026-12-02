/** Routing an SMS / statement account identifier to a place via account_aliases (§5.1 step 4, §5.2 step 2). */
import type { AccountRef, ParsedStatement } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import type { ImportStatementInput } from '../contracts.ts';
import { NettError } from '../errors.ts';
import { STATEMENT_KINDS } from './places.ts';
import type { PlaceRow, Places } from './places.ts';

const MIN_SUFFIX = 3;

function digits(value: string): string {
  return value.replaceAll(/\D/gu, '');
}

/**
 * The single statement place (bank / card of this bank) the identifier names: an exact alias of the
 * same kind, else (for account numbers and suffixes) an account number / suffix alias that agrees
 * on the trailing digits. Null when none or several places match.
 */
export async function routeRef(
  ctx: Ctx,
  places: Places,
  bankCode: string,
  ref: AccountRef,
): Promise<PlaceRow | null> {
  const aliases = await ctx.tx<{ account_id: string; kind: string; value: string }[]>`
    select al.account_id, al.kind, al.value
    from nett.account_aliases al join nett.accounts a on a.id = al.account_id
    where a.archived_at is null and a.kind in ('bank', 'credit_card')
      and (a.bank_code = ${bankCode} or a.bank_code is null)
      and al.kind in ('card_last4', 'account_number', 'account_suffix')`;
  const exact = new Set(
    aliases.filter((a) => a.kind === ref.kind && a.value === ref.value).map((a) => a.account_id),
  );
  let ids = exact;
  if (ids.size === 0 && ref.kind !== 'card_last4') {
    const wanted = digits(ref.value);
    ids = new Set(
      aliases
        .filter((a) => {
          if (a.kind === 'card_last4') return false;
          const have = digits(a.value);
          if (have.length < MIN_SUFFIX || wanted.length < MIN_SUFFIX) return false;
          return wanted.endsWith(have) || have.endsWith(wanted);
        })
        .map((a) => a.account_id),
    );
  }
  if (ids.size !== 1) return null;
  const [id] = [...ids];
  return id === undefined ? null : (places.byId.get(id) ?? null);
}

export function accountRefLabel(statement: ParsedStatement): string {
  const { value } = statement.account;
  return value.length > 4 ? `•••• ${value.slice(-4)}` : value;
}

export async function routeStatement(
  ctx: Ctx,
  places: Places,
  input: ImportStatementInput,
  statement: ParsedStatement,
): Promise<PlaceRow | null> {
  if (input.accountId !== undefined) {
    const place = places.get(input.accountId);
    if (!STATEMENT_KINDS.has(place.kind) || place.archived) {
      throw new NettError('invalid_input', 'statements import into a bank or card account');
    }
    // The caller chose the place; the file still says which account and bank it is from. A
    // statement of another account must never reconcile into this one "to the cent".
    if (place.bankCode !== null && place.bankCode !== statement.bankCode) {
      throw new NettError('invalid_input', `this statement is from another bank than ${place.name}`);
    }
    const named = await routeRef(ctx, places, statement.bankCode, statement.account);
    if (named !== null && named.id !== place.id) {
      throw new NettError(
        'invalid_input',
        `this statement is for ${accountRefLabel(statement)} (${named.name}), not ${place.name}`,
      );
    }
    return place;
  }
  return routeRef(ctx, places, statement.bankCode, statement.account);
}
