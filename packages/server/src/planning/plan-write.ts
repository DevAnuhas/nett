/** setPlan sections for payday planning (§5.7, §5.8): validated in depth, written through RLS. */
import { savingsQuestionKey } from '@nett/core/planning/index.ts';
import type { AccountKind } from '@nett/core/types.ts';
import { createAccount, updateAccount } from '../accounts.ts';
import type { Ctx } from '../db.ts';
import { maybeOne } from '../db.ts';
import { NettError } from '../errors.ts';
import { resolveQuestionsByKey } from '../questions-store.ts';
import { decideSavings } from './cycles.ts';
import { planningHooks } from './hooks.ts';
import { loadPlanSettings, requirePlace, toMinorOrNull } from './rows.ts';
import type { Owner } from './rows.ts';
import type { ValidSetPlan } from './validate.ts';

export type Section<S extends ValidSetPlan['section']> = Extract<ValidSetPlan, { section: S }>;

const FROM_KINDS: readonly AccountKind[] = ['bank', 'cash', 'wallet'];
const TO_KINDS: readonly AccountKind[] = ['bank', 'cash', 'wallet', 'investment'];

export async function setSavings(ctx: Ctx, input: Section<'savings'>): Promise<void> {
  const plan = await loadPlanSettings(ctx);
  const fromId = input.fromAccountId ?? plan.savingsFromAccountId;
  const toId = input.toAccountId ?? plan.savingsToAccountId;
  if (input.mode !== 'none') {
    if (fromId === null || toId === null) {
      throw new NettError(
        'invalid_input',
        'Say which account savings move from (fromAccountId) and to (toAccountId).',
      );
    }
    if (fromId === toId) {
      throw new NettError('invalid_input', 'Savings must move between two different accounts.');
    }
    const from = await requirePlace(ctx, fromId, { what: 'account savings move from', kinds: FROM_KINDS });
    await requirePlace(ctx, toId, {
      what: 'account savings move to',
      kinds: TO_KINDS,
      currency: from.currency ?? undefined,
    });
  }
  const value = input.mode === 'none' ? 0 : input.value;
  await ctx.tx`
    insert into nett.plan_settings (owner_id, savings_mode, savings_value, savings_from_account_id, savings_to_account_id)
    values (${ctx.userId}, ${input.mode}, ${value}, ${fromId}, ${toId})
    on conflict (owner_id) do update set savings_mode = excluded.savings_mode, savings_value = excluded.savings_value,
      savings_from_account_id = excluded.savings_from_account_id,
      savings_to_account_id = excluded.savings_to_account_id, updated_at = now()`;
  if (input.mode !== 'none' && toId !== null) await stopCountingSavings(ctx, toId);
}

/**
 * The account savings move to is not spending money (D-129): it stops counting toward Safe to
 * spend, unless the person set its switch themselves. Nothing here turns an account back on.
 */
async function stopCountingSavings(ctx: Ctx, accountId: string): Promise<void> {
  await ctx.tx`
    update nett.accounts set is_spendable = false
    where id = ${accountId} and is_spendable and not spendable_chosen`;
}

export async function setReserved(ctx: Ctx, input: Section<'reserved'>): Promise<void> {
  await ctx.tx`
    insert into nett.plan_settings (owner_id, reserved_minor) values (${ctx.userId}, ${input.amountMinor})
    on conflict (owner_id) do update set reserved_minor = excluded.reserved_minor, updated_at = now()`;
}

/** The income place a profile belongs to: an existing one (renamed if asked) or a new one. */
async function incomePlace(ctx: Ctx, input: Section<'income'>): Promise<string> {
  if (input.accountId === undefined) {
    const created = await createAccount(ctx, { kind: 'income', name: input.name ?? '' });
    return created.id;
  }
  const place = await requirePlace(ctx, input.accountId, { what: 'income source', kinds: ['income'] });
  if (input.name !== undefined && input.name !== place.name) {
    await updateAccount(ctx, place.id, { name: input.name });
  }
  return place.id;
}

/**
 * Income source + profile. Omitted fields keep their stored value; null clears payerPattern,
 * expectedMinor or expectedDay.
 */
export async function setIncome(ctx: Ctx, input: Section<'income'>): Promise<void> {
  const accountId = await incomePlace(ctx, input);
  const current = maybeOne(
    await ctx.tx<
      { payer_pattern: string | null; expected_minor: bigint | null; expected_day: number | null }[]
    >`
      select payer_pattern, expected_minor, expected_day from nett.income_profiles where account_id = ${accountId}`,
  );
  const payerPattern =
    input.payerPattern === undefined ? (current?.payer_pattern ?? null) : input.payerPattern;
  const expectedMinor =
    input.expectedMinor === undefined ? toMinorOrNull(current?.expected_minor) : input.expectedMinor;
  const expectedDay = input.expectedDay === undefined ? (current?.expected_day ?? null) : input.expectedDay;
  await ctx.tx`
    insert into nett.income_profiles (account_id, is_salary, payer_pattern, expected_minor, expected_day)
    values (${accountId}, ${input.isSalary}, ${payerPattern}, ${expectedMinor}, ${expectedDay})
    on conflict (account_id) do update set is_salary = excluded.is_salary, payer_pattern = excluded.payer_pattern,
      expected_minor = excluded.expected_minor, expected_day = excluded.expected_day`;
}

/** A per-cycle cap on a category (in the base currency); null removes it. */
export async function setCap(ctx: Ctx, owner: Owner, input: Section<'cap'>): Promise<void> {
  const category = await requirePlace(ctx, input.categoryId, {
    what: 'category',
    kinds: ['expense'],
    allowArchived: input.capMinor === null,
  });
  if (input.capMinor === null) {
    await ctx.tx`delete from nett.category_caps where category_account_id = ${category.id}`;
    return;
  }
  await ctx.tx`
    insert into nett.category_caps (category_account_id, cap_minor, currency)
    values (${category.id}, ${input.capMinor}, ${owner.baseCurrency})
    on conflict (owner_id, category_account_id) do update set cap_minor = excluded.cap_minor, currency = excluded.currency`;
}

/** Shared-bill templates belong to the engine (§5.5), which re-checks every place it references. */
export async function setSharedBill(ctx: Ctx, input: Section<'shared_bill'>): Promise<void> {
  await planningHooks().upsertSharedBillTemplate(ctx, input.template);
}

export async function setProject(ctx: Ctx, owner: Owner, input: Section<'project'>): Promise<void> {
  const p = input.project;
  if (p.id === undefined) {
    await ctx.tx`
      insert into nett.projects (name, budget_minor, currency, status)
      values (${p.name}, ${p.budgetMinor ?? null}, ${owner.baseCurrency}, ${p.status ?? 'active'})`;
    return;
  }
  const keepBudget = p.budgetMinor === undefined;
  const updated = await ctx.tx`
    update nett.projects set name = ${p.name},
      budget_minor = case when ${keepBudget} then budget_minor else ${p.budgetMinor ?? null}::bigint end,
      status = coalesce(${p.status ?? null}, status)
    where id = ${p.id}`;
  if (updated.count === 0) throw new NettError('not_found', 'project not found');
}

/**
 * savings_decision from set_plan: decide, then close the cycle's open payday question as
 * auto_resolved (answering it would apply the same decision again), by the dedupe key planning owns.
 */
export async function setSavingsDecision(ctx: Ctx, input: Section<'savings_decision'>): Promise<void> {
  await decideSavings(ctx, {
    cycleId: input.cycleId,
    decision: input.decision,
    amountMinor: input.amountMinor,
    confirmNotDuplicate: input.confirmNotDuplicate === true,
  });
  await resolveQuestionsByKey(ctx, savingsQuestionKey(input.cycleId), 'auto_resolved');
}
