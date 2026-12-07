/** Shared-bill templates (§5.5): stored shares are [{ person_account_id, weight }] (migration comment). */
import { normalizePattern } from '@nett/core/rules/index.ts';
import type { Ctx } from '../db.ts';
import { one } from '../db.ts';
import type { SharedBillTemplateInput } from '../contracts.ts';
import { NettError } from '../errors.ts';
import { cleanText } from './entry-kit.ts';
import { loadPlaces, MONEY_KINDS } from './places.ts';
import type { Places } from './places.ts';
import { isUuid, jsonValue } from './rows.ts';

const MAX_SHARES = 12;

/** The paying place (if any), my weight and every share make sense and are the user's. */
function validateParts(places: Places, input: SharedBillTemplateInput): void {
  if (input.accountId !== undefined && input.accountId !== null) {
    const account = places.get(input.accountId);
    if (!MONEY_KINDS.has(account.kind)) {
      throw new NettError('invalid_input', `${account.name} is not a money place`);
    }
  }
  if (!Number.isSafeInteger(input.myWeight) || input.myWeight < 0) {
    throw new NettError('invalid_input', 'my weight must be 0 or more');
  }
  if (input.shares.length === 0 || input.shares.length > MAX_SHARES) {
    throw new NettError('invalid_input', `1-${MAX_SHARES} people share a bill`);
  }
  const ids = new Set<string>();
  for (const share of input.shares) {
    const person = places.get(share.personId);
    if (person.kind !== 'person') throw new NettError('invalid_input', `${person.name} is not a person`);
    if (!Number.isSafeInteger(share.weight) || share.weight <= 0) {
      throw new NettError('invalid_input', 'share weights must be positive');
    }
    if (ids.has(person.id)) throw new NettError('invalid_input', 'each person appears once');
    ids.add(person.id);
  }
}

export async function upsertTemplate(ctx: Ctx, input: SharedBillTemplateInput): Promise<{ id: string }> {
  if (input.id !== undefined) {
    const found = isUuid(input.id)
      ? await ctx.tx<{ id: string }[]>`select id from nett.shared_bill_templates where id = ${input.id}`
      : [];
    if (found.length === 0) throw new NettError('not_found', 'template not found');
  }
  const places = await loadPlaces(ctx);
  const name = cleanText(input.name, 'name', 80);
  const pattern = normalizePattern(input.matchPattern);
  if (pattern.length < 2 || pattern.length > 120) {
    throw new NettError('invalid_input', 'the pattern must be 2-120 characters');
  }
  const category = places.get(input.myCategoryId);
  if (category.kind !== 'expense') throw new NettError('invalid_input', `${category.name} is not a category`);
  validateParts(places, input);
  const shares = jsonValue(input.shares.map((s) => ({ person_account_id: s.personId, weight: s.weight })));
  const values = {
    name,
    match_pattern: pattern,
    account_id: input.accountId ?? null,
    my_category_account_id: category.id,
    my_weight: input.myWeight,
    active: input.active ?? true,
    authored_by_owner: ctx.actor.type === 'web',
  };
  if (input.id !== undefined) {
    const rows = await ctx.tx<{ id: string }[]>`
      update nett.shared_bill_templates set name = ${values.name}, match_pattern = ${values.match_pattern},
        account_id = ${values.account_id}, my_category_account_id = ${values.my_category_account_id},
        my_weight = ${values.my_weight}, shares = ${ctx.tx.json(shares)}, active = ${values.active},
        authored_by_owner = ${values.authored_by_owner}
      where id = ${input.id} returning id`;
    return one(rows, 'template');
  }
  return one(
    await ctx.tx<{ id: string }[]>`
      insert into nett.shared_bill_templates (name, match_pattern, account_id, my_category_account_id, my_weight, shares,
                                              active, authored_by_owner)
      values (${values.name}, ${values.match_pattern}, ${values.account_id}, ${values.my_category_account_id}, ${values.my_weight},
              ${ctx.tx.json(shares)}, ${values.active}, ${values.authored_by_owner})
      returning id`,
  );
}
